import { documentStatuses } from '@evidence/shared';
import { sql } from 'drizzle-orm';
import {
  AnyPgColumn,
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  PgTableExtraConfigValue,
  text,
  timestamp,
  unique,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import { createdAt, tsvector, updatedAt } from './columns.js';
import { groups } from './groups.js';
import { memberships } from './memberships.js';
import { tenantIsolationPolicy } from './rls.js';
import { tenants } from './tenants.js';
import { users } from './users.js';

// Every reference between these tables includes tenant_id (composite foreign keys), so a row
// can never point into another tenant, whatever the application code does.

/** text-embedding-3-small. Another model with other dimensions needs its own column. */
export const EMBEDDING_DIMENSIONS = 1536;

export const documentStatus = pgEnum('document_status', documentStatuses);

export const aclPrincipalType = pgEnum('acl_principal_type', ['workspace', 'group', 'user']);

const sha256Hex = (column: AnyPgColumn) => sql`${column} ~ '^[0-9a-f]{64}$'`;

export const collections = pgTable(
  'collections',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    description: text(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('collections_tenant_name_unique').on(t.tenantId, t.name),
    unique('collections_tenant_id_unique').on(t.tenantId, t.id),
    tenantIsolationPolicy(t.tenantId),
  ],
);

export const documents = pgTable(
  'documents',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    collectionId: uuid().notNull(),
    title: text().notNull(),
    /** The latest version that finished indexing; null until the first one does. */
    currentVersionId: uuid(),
    /** True while a sharing change is being copied onto the chunks: hidden from search. */
    aclPending: boolean().notNull().default(false),
    /** When the pending sharing change was made; the worker's sweep re-queues old ones. */
    aclPendingSince: timestamp({ withTimezone: true }),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  // Annotated: documents and document_versions reference each other.
  (t): PgTableExtraConfigValue[] => [
    unique('documents_tenant_id_unique').on(t.tenantId, t.id),
    // No action (not cascade): a collection with documents can't be deleted, while deleting
    // the tenant still removes both.
    foreignKey({
      name: 'documents_collection_fk',
      columns: [t.tenantId, t.collectionId],
      foreignColumns: [collections.tenantId, collections.id],
    }),
    foreignKey({
      name: 'documents_current_version_fk',
      columns: [t.tenantId, t.currentVersionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.id],
    }),
    index('documents_tenant_collection_created_idx').on(
      t.tenantId,
      t.collectionId,
      t.createdAt.desc(),
    ),
    check('documents_acl_pending_since', sql`${t.aclPending} = (${t.aclPendingSince} is not null)`),
    // For the sweep that re-queues sharing changes (stale_acl_pending_documents, 0013).
    index('documents_acl_pending_since_idx')
      .on(t.aclPendingSince)
      .where(sql`${t.aclPending}`),
    tenantIsolationPolicy(t.tenantId),
  ],
);

/** One uploaded file of a document and its ingestion progress. */
export const documentVersions = pgTable(
  'document_versions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    documentId: uuid().notNull(),
    version: integer().notNull(),
    s3Key: text().notNull(),
    fileName: text().notNull(),
    mimeType: text().notNull(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    /** SHA-256 of the file, lowercase hex; finds duplicate uploads in the workspace. */
    contentHash: text().notNull(),
    status: documentStatus().notNull().default('queued'),
    /** Why ingestion failed, safe to show to the user. */
    error: text(),
    indexedAt: timestamp({ withTimezone: true }),
    uploadedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  // Annotated: documents and document_versions reference each other.
  (t): PgTableExtraConfigValue[] => [
    unique('document_versions_s3_key_unique').on(t.s3Key),
    unique('document_versions_document_version_unique').on(t.documentId, t.version),
    unique('document_versions_tenant_id_unique').on(t.tenantId, t.id),
    // Target of the chunks FK: a chunk's document must be its version's document.
    unique('document_versions_tenant_document_id_unique').on(t.tenantId, t.documentId, t.id),
    foreignKey({
      name: 'document_versions_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documents.tenantId, documents.id],
    }).onDelete('cascade'),
    check('document_versions_version_positive', sql`${t.version} > 0`),
    check('document_versions_size_non_negative', sql`${t.sizeBytes} >= 0`),
    check('document_versions_content_hash_format', sha256Hex(t.contentHash)),
    index('document_versions_tenant_content_hash_idx').on(t.tenantId, t.contentHash),
    // For the sweep that re-queues versions stuck in `queued` (stale_queued_versions, 0007).
    index('document_versions_queued_created_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'queued'`),
    tenantIsolationPolicy(t.tenantId),
  ],
);

/** Who a document is shared with. Copied onto its chunks as `allowed_principals`. */
export const documentAcl = pgTable(
  'document_acl',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    documentId: uuid().notNull(),
    principalType: aclPrincipalType().notNull(),
    groupId: uuid(),
    userId: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: 'document_acl_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documents.tenantId, documents.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'document_acl_group_fk',
      columns: [t.tenantId, t.groupId],
      foreignColumns: [groups.tenantId, groups.id],
    }).onDelete('cascade'),
    // Through memberships, so only members of the same workspace can be granted access.
    foreignKey({
      name: 'document_acl_membership_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }).onDelete('cascade'),
    check(
      'document_acl_principal_matches_type',
      sql`(${t.principalType} = 'workspace' and ${t.groupId} is null and ${t.userId} is null)
        or (${t.principalType} = 'group' and ${t.groupId} is not null and ${t.userId} is null)
        or (${t.principalType} = 'user' and ${t.userId} is not null and ${t.groupId} is null)`,
    ),
    unique('document_acl_entry_unique')
      .on(t.documentId, t.principalType, t.groupId, t.userId)
      .nullsNotDistinct(),
    tenantIsolationPolicy(t.tenantId),
  ],
);

/** Searchable passages of one document version. */
export const chunks = pgTable(
  'chunks',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    documentId: uuid().notNull(),
    versionId: uuid().notNull(),
    /** Position in the version, from 0; unique so re-running ingestion can't duplicate. */
    chunkIndex: integer().notNull(),
    text: text().notNull(),
    /** SHA-256 of `text`, lowercase hex; a new version reuses embeddings of unchanged text. */
    textHash: text().notNull(),
    tokenCount: integer().notNull(),
    /** Pages the chunk spans (1-based); null for formats without pages (Markdown, text). */
    pageStart: integer(),
    pageEnd: integer(),
    headingPath: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Character range in the extracted text, so a citation can highlight the exact span. */
    charStart: integer().notNull(),
    charEnd: integer().notNull(),
    embedding: vector({ dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    embeddingModel: text().notNull(),
    tsv: tsvector()
      .notNull()
      .generatedAlwaysAs((): ReturnType<typeof sql> => sql`to_tsvector('english', ${chunks.text})`),
    /** The document's ACL as principals (see packages/shared principals.ts). Never empty. */
    allowedPrincipals: text().array().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: 'chunks_version_fk',
      columns: [t.tenantId, t.documentId, t.versionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.documentId, documentVersions.id],
    }).onDelete('cascade'),
    unique('chunks_version_index_unique').on(t.versionId, t.chunkIndex),
    check('chunks_index_non_negative', sql`${t.chunkIndex} >= 0`),
    check('chunks_text_hash_format', sha256Hex(t.textHash)),
    check('chunks_char_range', sql`${t.charStart} >= 0 and ${t.charEnd} > ${t.charStart}`),
    check(
      'chunks_page_range',
      sql`(${t.pageStart} is null and ${t.pageEnd} is null)
        or (${t.pageStart} >= 1 and ${t.pageEnd} >= ${t.pageStart})`,
    ),
    // An empty list would make the chunk silently unreachable; refuse it instead.
    check('chunks_allowed_principals_not_empty', sql`cardinality(${t.allowedPrincipals}) > 0`),
    index('chunks_embedding_hnsw_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
    index('chunks_tsv_gin_idx').using('gin', t.tsv),
    index('chunks_allowed_principals_gin_idx').using('gin', t.allowedPrincipals),
    index('chunks_tenant_version_idx').on(t.tenantId, t.versionId),
    index('chunks_version_text_hash_idx').on(t.versionId, t.textHash),
    tenantIsolationPolicy(t.tenantId),
  ],
);

export type Collection = typeof collections.$inferSelect;
export type NewCollection = typeof collections.$inferInsert;
export type Document = typeof documents.$inferSelect;
export type NewDocument = typeof documents.$inferInsert;
export type DocumentVersion = typeof documentVersions.$inferSelect;
export type NewDocumentVersion = typeof documentVersions.$inferInsert;
export type DocumentAclEntry = typeof documentAcl.$inferSelect;
export type NewDocumentAclEntry = typeof documentAcl.$inferInsert;
export type Chunk = typeof chunks.$inferSelect;
export type NewChunk = typeof chunks.$inferInsert;
