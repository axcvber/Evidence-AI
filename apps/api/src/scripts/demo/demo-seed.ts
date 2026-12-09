import { createHash } from 'node:crypto';
import {
  Database,
  documents,
  documentVersions,
  loadUserPrincipals,
  readableDocuments,
  withTenantContext,
} from '@evidence/db';
import type { CorpusSharing } from '@evidence/evals';
import type { EvalSetFile } from '@evidence/shared';
import { DocumentSharing, DocumentStatus, inProgressStatuses } from '@evidence/shared';
import { HttpStatus } from '@nestjs/common';
import { Queue } from 'bullmq';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DomainError } from '../../common/domain-error.js';
import type { Actor } from '../../documents/actor.js';
import { CollectionsService } from '../../documents/collections.service.js';
import { DocumentQueriesService } from '../../documents/document-queries.service.js';
import { DocumentsService } from '../../documents/documents.service.js';
import { EvalCandidatesService } from '../../evals/eval-candidates.service.js';
import { EvalsService } from '../../evals/evals.service.js';
import { GroupsService } from '../../groups/groups.service.js';
import { ObjectStorage } from '../../storage/object-storage.js';
import { runInTenantTransaction } from '../../tenancy/run-in-tenant-transaction.js';
import { TenantDb } from '../../tenancy/tenant-db.js';
import { ensureMember, ensureUser, ensureWorkspace, SeedAccounts } from '../seed-accounts.js';

// The demo workspace: three people, two groups, and the corpus uploaded through the same
// services as the API (validation, duplicate checks, sharing, queueing). Idempotent: an
// unchanged file is skipped, a changed one becomes a new version.

export const DEMO_WORKSPACE = { slug: 'demo', name: 'Evidence Demo' } as const;

export const DEMO_PEOPLE = {
  // Owner, in no group: sharing decides what she reads, not her role.
  admin: { email: 'admin@demo.example', name: 'Ada Admin' },
  // Editors who upload their team's documents.
  hr: { email: 'hr@demo.example', name: 'Holly HR' },
  engineering: { email: 'engineering@demo.example', name: 'Eli Engineer' },
} as const;

export const DEMO_GROUPS = { hr: 'HR', engineering: 'Engineering' } as const;

/** Who and where; tests pass their own so they never touch a real demo workspace. */
export interface DemoConfig {
  workspace: { slug: string; name: string };
  people: Record<keyof typeof DEMO_PEOPLE, { email: string; name: string }>;
}

export const DEMO_CONFIG: DemoConfig = { workspace: DEMO_WORKSPACE, people: DEMO_PEOPLE };

export interface DemoFile {
  collection: string;
  sharing: CorpusSharing;
  title: string;
  fileName: string;
  body: string;
}

export interface DemoSeedDeps extends SeedAccounts {
  /** Connected as evidence_app: every query runs in the demo tenant's transaction. */
  db: Database;
  storage: ObjectStorage;
  ingestion: Queue;
  /** Sharing changes; the seed itself never changes sharing. */
  documentAcl: Queue;
}

export type FileOutcome = 'added' | 'unchanged' | 'new-version' | 'retried' | 'skipped';

export interface DemoSeedResult {
  tenantId: string;
  userIds: Record<keyof typeof DEMO_PEOPLE, string>;
  counts: Record<FileOutcome, number>;
  /** Files left alone, and why. */
  skipped: { title: string; reason: string }[];
  /** The eval set: imported, or already there with the file's new cases appended; null: none given. */
  evalSet: { imported: true } | { imported: false; casesAdded: number } | null;
}

interface ExistingDocument {
  id: string;
  contentHash: string;
  status: DocumentStatus;
}

const sha256Hex = (body: Buffer) => createHash('sha256').update(body).digest('hex');

export async function seedDemo(
  deps: DemoSeedDeps,
  files: readonly DemoFile[],
  password: string,
  {
    config = DEMO_CONFIG,
    onFile,
    evalSet,
  }: {
    config?: DemoConfig;
    onFile?: (done: number, total: number) => void;
    /** Imported once: an existing set with its name is left as it is. */
    evalSet?: EvalSetFile;
  } = {},
): Promise<DemoSeedResult> {
  const { people } = config;
  const userIds = {
    admin: await ensureUser(deps, people.admin, password),
    hr: await ensureUser(deps, people.hr, password),
    engineering: await ensureUser(deps, people.engineering, password),
  };
  const tenantId = await ensureWorkspace(deps, config.workspace, userIds.admin);
  await ensureMember(deps, tenantId, userIds.hr, 'editor');
  await ensureMember(deps, tenantId, userIds.engineering, 'editor');

  const tenantDb = new TenantDb();
  const groups = new GroupsService(tenantDb);
  const collections = new CollectionsService(tenantDb);
  const queries = new DocumentQueriesService(tenantDb, deps.ingestion);
  const documentsService = new DocumentsService(
    tenantDb,
    deps.storage,
    collections,
    queries,
    deps.ingestion,
    deps.documentAcl,
  );
  const as = <T>(actor: Actor, fn: () => Promise<T>) => runInTenantTransaction(deps.db, actor, fn);
  const admin: Actor = { tenantId, userId: userIds.admin };

  // Groups and their members.
  const groupIds = await as(admin, async () => {
    const existing = (await groups.list(100)).items;
    const ensure = async (name: string) =>
      existing.find((group) => group.name === name)?.id ??
      (await groups.create(tenantId, { name })).id;
    const ids = {
      hr: await ensure(DEMO_GROUPS.hr),
      engineering: await ensure(DEMO_GROUPS.engineering),
    };
    await groups.addMember(admin, ids.hr, userIds.hr);
    await groups.addMember(admin, ids.engineering, userIds.engineering);
    return ids;
  });

  // Collections, by name.
  const collectionIds = await as(admin, async () => {
    const existing = (await collections.list(100)).items;
    const ids = new Map(existing.map((collection) => [collection.name, collection.id]));
    for (const name of new Set(files.map((file) => file.collection))) {
      if (!ids.has(name))
        ids.set(name, (await collections.create(tenantId, userIds.admin, { name })).id);
    }
    return ids;
  });

  const sharingOf = (sharing: CorpusSharing): DocumentSharing =>
    sharing === 'workspace'
      ? { type: 'workspace' }
      : { type: 'restricted', groupIds: [groupIds[sharing]], userIds: [] };
  // Each team uploads its own documents, so the uploader can always read (and update) them.
  const uploaderOf = (sharing: CorpusSharing): Actor => ({
    tenantId,
    userId: sharing === 'engineering' ? userIds.engineering : userIds.hr,
  });

  const counts: Record<FileOutcome, number> = {
    added: 0,
    unchanged: 0,
    'new-version': 0,
    retried: 0,
    skipped: 0,
  };
  const skipped: DemoSeedResult['skipped'] = [];
  let done = 0;
  for (const file of files) {
    const collectionId = collectionIds.get(file.collection);
    if (!collectionId) throw new Error(`No collection ${file.collection}`);
    const actor = uploaderOf(file.sharing);
    try {
      const outcome = await seedFile(deps, documentsService, actor, file, {
        collectionId,
        sharing: sharingOf(file.sharing),
      });
      counts[outcome]++;
    } catch (error) {
      // A refusal (e.g. the same text as another page) is reported; anything else stops the seed.
      if (!(error instanceof DomainError)) throw error;
      counts.skipped++;
      skipped.push({ title: file.title, reason: error.message });
    }
    onFile?.(++done, files.length);
  }
  const evalSetOutcome = evalSet
    ? await as(admin, async () => {
        const evals = new EvalsService(tenantDb, new EvalCandidatesService(tenantDb));
        const existing = await evals.findSetByName(evalSet.name);
        if (existing) {
          const casesAdded = await evals.appendNewCases(admin, existing.id, evalSet);
          return { imported: false as const, casesAdded };
        }
        await evals.importSet(admin, evalSet);
        return { imported: true as const };
      })
    : null;
  return { tenantId, userIds, counts, skipped, evalSet: evalSetOutcome };
}

async function seedFile(
  deps: DemoSeedDeps,
  service: DocumentsService,
  actor: Actor,
  file: DemoFile,
  target: { collectionId: string; sharing: DocumentSharing },
): Promise<FileOutcome> {
  const body = Buffer.from(file.body, 'utf8');
  const contentHash = sha256Hex(body);
  const existing = await findDocument(deps.db, actor, target.collectionId, file.title);
  const as = <T>(fn: () => Promise<T>) => runInTenantTransaction(deps.db, actor, fn);

  if (existing?.contentHash === contentHash) {
    if (existing.status !== 'failed') return 'unchanged';
    await as(() => service.retry(actor, existing.id));
    return 'retried';
  }
  if (existing && inProgressStatuses.includes(existing.status)) {
    throw new VersionStillIndexing();
  }

  // The browser's path: a presigned URL for exactly this file, a PUT, then create.
  const ticket = await as(() =>
    service.initiateUpload(actor, {
      fileName: file.fileName,
      mimeType: 'text/markdown',
      sizeBytes: body.length,
      contentHash,
      documentId: existing?.id,
    }),
  );
  const put = await fetch(ticket.url, {
    method: 'PUT',
    body: new Uint8Array(body),
    headers: ticket.headers,
  });
  if (!put.ok) throw new Error(`Storage refused ${file.fileName}: HTTP ${String(put.status)}`);

  if (existing) {
    await as(() =>
      service.createVersion(actor, existing.id, {
        uploadId: ticket.uploadId,
        fileName: file.fileName,
      }),
    );
    return 'new-version';
  }
  await as(() =>
    service.create(actor, {
      uploadId: ticket.uploadId,
      collectionId: target.collectionId,
      fileName: file.fileName,
      title: file.title,
      sharing: target.sharing,
    }),
  );
  return 'added';
}

class VersionStillIndexing extends DomainError {
  override readonly name = 'VersionStillIndexing';
  readonly status = HttpStatus.CONFLICT;
  readonly code = 'VERSION_IN_PROGRESS';

  constructor() {
    super('Changed, but its current version is still indexing; run the seed again later.');
  }
}

/** The uploader's document with this title in the collection, with its latest version. */
async function findDocument(
  db: Database,
  actor: Actor,
  collectionId: string,
  title: string,
): Promise<ExistingDocument | null> {
  return withTenantContext(db, actor, async (tx) => {
    const principals = await loadUserPrincipals(tx, actor.userId);
    const [row] = await tx
      .select({
        id: documents.id,
        contentHash: documentVersions.contentHash,
        status: documentVersions.status,
      })
      .from(documents)
      .innerJoin(documentVersions, eq(documentVersions.documentId, documents.id))
      .where(
        and(
          eq(documents.collectionId, collectionId),
          eq(documents.title, title),
          readableDocuments(principals),
        ),
      )
      .orderBy(desc(documentVersions.version))
      .limit(1);
    return row ?? null;
  });
}

export interface DemoStatus {
  counts: Partial<Record<DocumentStatus, number>>;
  failed: { title: string; error: string | null }[];
}

/**
 * Every demo document's latest status, whoever it is shared with (RLS still limits it to the
 * demo workspace). For the seed's report only, never for something a user sees.
 */
export async function demoStatus(db: Database, tenantId: string): Promise<DemoStatus> {
  return withTenantContext(db, { tenantId }, async (tx) => {
    const result = await tx.execute<{
      title: string;
      status: DocumentStatus;
      error: string | null;
    }>(
      sql`
        select d.title, latest.status, latest.error
        from ${documents} d
        join lateral (
          select v.status, v.error from ${documentVersions} v
          where v.document_id = d.id order by v.version desc limit 1
        ) latest on true`,
    );
    const counts: DemoStatus['counts'] = {};
    for (const row of result.rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
    return {
      counts,
      failed: result.rows
        .filter((row) => row.status === 'failed')
        .map((row) => ({ title: row.title, error: row.error })),
    };
  });
}
