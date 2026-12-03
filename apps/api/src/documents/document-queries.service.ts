import {
  chunks,
  collections,
  documentAcl,
  documents,
  documentVersions,
  groups,
  loadUserPrincipals,
  readableDocuments,
  users,
} from '@evidence/db';
import {
  DocumentChunk,
  DocumentDetail,
  DocumentStatus,
  DocumentSummary,
  IngestProgressInfo,
  inProgressStatuses,
  ingestProgressSchema,
} from '@evidence/shared';
import { Inject, Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { and, asc, desc, eq, gt, gte, SQL, sql } from 'drizzle-orm';
import { decodeCursor, toPage } from '../common/cursor.js';
import { INGESTION } from '../queue/queue.module.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import type { Actor } from './actor.js';
import { DocumentNotFoundError, VersionNotFoundError } from './document.errors.js';

// Extends Record so it fits execute()'s row constraint.
interface LatestRow extends Record<string, unknown> {
  id: string;
  title: string;
  collection_id: string;
  created_at: Date;
  /** created_at as Postgres prints it: exact to the microsecond, for the cursor. */
  cursor_at: string;
  version_id: string;
  version: number;
  current_version: number | null;
  acl_pending: boolean;
  status: DocumentStatus;
  error: string | null;
  file_name: string;
  size_bytes: string | number;
}

interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * Reading documents. Every query is limited to documents the caller can read
 * (`readableDocuments`): one they can't is simply not found, here and in every other endpoint.
 */
@Injectable()
export class DocumentQueriesService {
  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(INGESTION) private readonly ingestion: Queue,
  ) {}

  async list(
    actor: Actor,
    query: {
      limit: number;
      cursor?: string | undefined;
      collectionId?: string;
      status?: DocumentStatus;
    },
  ): Promise<Page<DocumentSummary>> {
    const after = query.cursor ? decodeCursor(query.cursor, 2) : undefined;
    const rows = await this.latest(
      actor,
      [
        query.collectionId ? sql`${documents.collectionId} = ${query.collectionId}` : undefined,
        query.status ? sql`latest.status = ${query.status}` : undefined,
        after
          ? sql`(${documents.createdAt}, ${documents.id}) < (${after[0]}::timestamptz, ${after[1]}::uuid)`
          : undefined,
      ],
      query.limit + 1,
    );
    const page = toPage(rows, query.limit, (row) => [row.cursor_at, row.id]);
    return {
      items: await Promise.all(page.items.map((row) => this.toSummary(row))),
      nextCursor: page.nextCursor,
    };
  }

  /** One readable document's summary, e.g. after a retry. */
  async summary(actor: Actor, documentId: string): Promise<DocumentSummary> {
    const [row] = await this.latest(actor, [sql`${documents.id} = ${documentId}`], 1);
    if (!row) throw new DocumentNotFoundError();
    return this.toSummary(row);
  }

  /** Throws unless the document exists and the caller can read it. */
  async assertReadable(actor: Actor, documentId: string): Promise<void> {
    const principals = await loadUserPrincipals(this.tenantDb.tx, actor.userId);
    const [row] = await this.tenantDb.tx
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.id, documentId), readableDocuments(principals)));
    if (!row) throw new DocumentNotFoundError();
  }

  async get(actor: Actor, documentId: string): Promise<DocumentDetail> {
    const summary = await this.summary(actor, documentId);
    const tx = this.tenantDb.tx;
    const [meta] = await tx
      .select({ collectionName: collections.name, currentVersionId: documents.currentVersionId })
      .from(documents)
      .innerJoin(collections, eq(collections.id, documents.collectionId))
      .where(eq(documents.id, documentId));
    const acl = await tx
      .select({
        type: documentAcl.principalType,
        groupId: groups.id,
        groupName: groups.name,
        userId: users.id,
        userName: users.name,
      })
      .from(documentAcl)
      .leftJoin(groups, eq(groups.id, documentAcl.groupId))
      .leftJoin(users, eq(users.id, documentAcl.userId))
      .where(eq(documentAcl.documentId, documentId))
      .orderBy(asc(groups.name), asc(users.name));
    const versions = await tx
      .select({
        id: documentVersions.id,
        version: documentVersions.version,
        fileName: documentVersions.fileName,
        mimeType: documentVersions.mimeType,
        sizeBytes: documentVersions.sizeBytes,
        status: documentVersions.status,
        error: documentVersions.error,
        uploadedBy: users.name,
        createdAt: documentVersions.createdAt,
        indexedAt: documentVersions.indexedAt,
      })
      .from(documentVersions)
      .leftJoin(users, eq(users.id, documentVersions.uploadedBy))
      .where(eq(documentVersions.documentId, documentId))
      .orderBy(desc(documentVersions.version));

    const groupEntries = acl.flatMap((entry) =>
      entry.type === 'group' && entry.groupId && entry.groupName
        ? [{ id: entry.groupId, name: entry.groupName }]
        : [],
    );
    const userEntries = acl.flatMap((entry) =>
      entry.type === 'user' && entry.userId && entry.userName !== null
        ? [{ id: entry.userId, name: entry.userName }]
        : [],
    );
    return {
      ...summary,
      collectionName: meta?.collectionName ?? '',
      sharing: acl.some((entry) => entry.type === 'workspace')
        ? { type: 'workspace' }
        : { type: 'restricted', groups: groupEntries, users: userEntries },
      currentVersionId: meta?.currentVersionId ?? null,
      versions: versions.map((v) => ({
        ...v,
        createdAt: v.createdAt.toISOString(),
        indexedAt: v.indexedAt?.toISOString() ?? null,
      })),
    };
  }

  /**
   * A version's chunks in document order: by default the current version's (what search
   * uses), or any version of the document, e.g. an older one kept for audit.
   */
  async chunks(
    actor: Actor,
    documentId: string,
    query: {
      limit: number;
      cursor?: string | undefined;
      versionId?: string | undefined;
      fromIndex?: number | undefined;
    },
  ): Promise<Page<DocumentChunk>> {
    await this.assertReadable(actor, documentId);
    const tx = this.tenantDb.tx;
    const versionId = query.versionId ?? (await this.currentVersionId(documentId));
    if (query.versionId) {
      const [version] = await tx
        .select({ id: documentVersions.id })
        .from(documentVersions)
        .where(
          and(
            eq(documentVersions.id, query.versionId),
            eq(documentVersions.documentId, documentId),
          ),
        );
      if (!version) throw new VersionNotFoundError();
    }
    if (!versionId) return { items: [], nextCursor: null };

    const after = query.cursor ? Number(decodeCursor(query.cursor, 1)[0]) : undefined;
    const rows = await tx
      .select({
        id: chunks.id,
        index: chunks.chunkIndex,
        text: chunks.text,
        headingPath: chunks.headingPath,
        pageStart: chunks.pageStart,
        pageEnd: chunks.pageEnd,
        tokenCount: chunks.tokenCount,
      })
      .from(chunks)
      .where(
        and(
          eq(chunks.versionId, versionId),
          eq(chunks.documentId, documentId),
          after === undefined || Number.isNaN(after) ? undefined : gt(chunks.chunkIndex, after),
          query.fromIndex === undefined ? undefined : gte(chunks.chunkIndex, query.fromIndex),
        ),
      )
      .orderBy(asc(chunks.chunkIndex))
      .limit(query.limit + 1);
    return toPage(rows, query.limit, (row) => [String(row.index)]);
  }

  private async currentVersionId(documentId: string): Promise<string | null> {
    const [row] = await this.tenantDb.tx
      .select({ id: documents.currentVersionId })
      .from(documents)
      .where(eq(documents.id, documentId));
    return row?.id ?? null;
  }

  /** Readable documents with their latest version, newest first. */
  private async latest(actor: Actor, filters: (SQL | undefined)[], limit: number) {
    const tx = this.tenantDb.tx;
    const principals = await loadUserPrincipals(tx, actor.userId);
    const where = [readableDocuments(principals), ...filters.filter((f) => f !== undefined)];
    const result = await tx.execute<LatestRow>(sql`
      select ${documents.id} as id, ${documents.title} as title,
             ${documents.collectionId} as collection_id, ${documents.createdAt} as created_at,
             ${documents.createdAt}::text as cursor_at, ${documents.aclPending} as acl_pending,
             latest.id as version_id, latest.version, latest.status, latest.error,
             latest.file_name, latest.size_bytes,
             (select c.version from ${documentVersions} c
               where c.id = ${documents.currentVersionId}) as current_version
      from ${documents}
      join lateral (
        select v.id, v.version, v.status, v.error, v.file_name, v.size_bytes
        from ${documentVersions} v
        where v.document_id = ${documents.id}
        order by v.version desc
        limit 1
      ) latest on true
      where ${sql.join(where, sql` and `)}
      order by ${documents.createdAt} desc, ${documents.id} desc
      limit ${limit}
    `);
    return result.rows.map((row) => ({ ...row, created_at: new Date(row.created_at) }));
  }

  private async toSummary(row: LatestRow): Promise<DocumentSummary> {
    return {
      id: row.id,
      title: row.title,
      collectionId: row.collection_id,
      status: row.status,
      error: row.error,
      progress: inProgressStatuses.includes(row.status)
        ? await this.progress(row.version_id)
        : null,
      fileName: row.file_name,
      sizeBytes: Number(row.size_bytes),
      version: row.version,
      currentVersion: row.current_version,
      aclPending: row.acl_pending,
      createdAt: row.created_at.toISOString(),
    };
  }

  /** The worker's progress on a version (BullMQ job id = version id), if it reported any. */
  private async progress(versionId: string): Promise<IngestProgressInfo | null> {
    const job = await this.ingestion.getJob(versionId);
    const parsed = ingestProgressSchema.safeParse(job?.progress);
    return parsed.success ? parsed.data : null;
  }
}
