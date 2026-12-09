import {
  CostLimitExceededError,
  embedForTenant,
  Embedder,
  passageInput,
  UsageLimits,
} from '@evidence/ai';
import {
  chunks as chunksTable,
  Database,
  documentAcl,
  documents,
  documentVersions,
  Transaction,
  withTenantContext,
} from '@evidence/db';
import {
  AclEntry,
  aclToPrincipals,
  IngestDocumentJob,
  ingestDocumentJobSchema,
} from '@evidence/shared';
import { UnrecoverableError } from 'bullmq';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { ObjectReader } from '../storage/object-reader.js';
import { runTenantJob } from '../tenancy/run-tenant-job.js';
import {
  chunkDocument,
  ChunkingOptions,
  DEFAULT_CHUNKING,
  DocumentChunk,
} from './chunking/chunk-document.js';
import { countTokens } from './chunking/tokens.js';
import { parseFile } from './parsing/parse.js';
import { ParseError } from './parsing/parse-error.js';

export interface IngestionDeps {
  db: Database;
  reader: Pick<ObjectReader, 'read'>;
  /** Null when no provider is configured (no OPENAI_API_KEY outside production). */
  embedder: Embedder | null;
  /** The workspace usage limit indexing counts toward (MONTHLY_USAGE_LIMIT_USD). */
  limits: UsageLimits;
  chunking?: ChunkingOptions;
  /** Progress for the UI's status cards (the BullMQ worker passes job.updateProgress). */
  onProgress?: (progress: IngestProgress) => Promise<void> | void;
}

export interface IngestProgress {
  stage: 'parsing' | 'chunking' | 'embedding' | 'writing';
  /** 0–100. */
  percent: number;
}

export type IngestOutcome =
  | {
      status: 'ready';
      characters: number;
      pages: number | null;
      headings: number;
      chunks: number;
      /** Chunks sent to the embedding provider; the rest reused an earlier version's vector. */
      embedded: number;
      reused: number;
    }
  | { status: 'skipped'; reason: string };

interface VersionToIngest {
  /** The document's title: part of every chunk's embedding input. */
  title: string;
  s3Key: string;
  fileName: string;
  mimeType: string;
}

type Claim = { job: IngestDocumentJob; version: VersionToIngest } | { skip: string };

/** Ingestion can't succeed and retrying won't change that; the message is shown to the user. */
class IndexingError extends Error {
  override readonly name = 'IndexingError';
}

const NOT_CONFIGURED = "Document indexing isn't configured. Ask an administrator to set it up.";
const NOT_SHARED = "This document isn't shared with anyone, so it can't be indexed.";
/** Chunks per INSERT, well under Postgres's 65,535 bind parameters. */
const INSERT_BATCH = 500;

/**
 * Marks the version `parsing` in its own short transaction, so the UI shows progress while the
 * work runs. Only queued versions, or ones a crashed attempt left in `parsing` or `embedding`,
 * are taken: a finished, failed or deleted version means there is nothing left to do. RLS
 * limits the lookup to the job's tenant, so a job naming another tenant's version finds nothing.
 */
function claimVersion(db: Database, rawPayload: unknown): Promise<Claim> {
  return runTenantJob(db, ingestDocumentJobSchema, rawPayload, async (tx, job) => {
    const [version] = await tx
      .select({
        title: documents.title,
        status: documentVersions.status,
        s3Key: documentVersions.s3Key,
        fileName: documentVersions.fileName,
        mimeType: documentVersions.mimeType,
      })
      .from(documentVersions)
      .innerJoin(documents, eq(documents.id, documentVersions.documentId))
      .where(
        and(
          eq(documentVersions.id, job.versionId),
          eq(documentVersions.documentId, job.documentId),
        ),
      );
    if (!version) return { skip: 'version not found' };
    if (version.status === 'ready' || version.status === 'failed') {
      return { skip: `version is ${version.status}` };
    }
    await tx
      .update(documentVersions)
      .set({ status: 'parsing', error: null })
      .where(eq(documentVersions.id, job.versionId));
    return { job, version };
  });
}

function inTenant<T>(db: Database, job: IngestDocumentJob, fn: (tx: Transaction) => Promise<T>) {
  return withTenantContext(db, { tenantId: job.tenantId, userId: job.actorUserId }, fn);
}

async function setStatus(
  db: Database,
  job: IngestDocumentJob,
  status: 'embedding' | 'failed',
  error: string | null = null,
): Promise<void> {
  await inTenant(db, job, (tx) =>
    tx
      .update(documentVersions)
      .set({ status, error })
      .where(eq(documentVersions.id, job.versionId)),
  );
}

/**
 * What the model sees: the title and heading path give the passage its context; the stored
 * text doesn't change.
 */
const embeddingInput = (chunk: DocumentChunk, title: string): string =>
  passageInput({ title, headingPath: chunk.headingPath, text: chunk.text });

/**
 * Same passage, same context, same model: the vector is the same, so it can be reused. A
 * document's title never changes (new versions keep it), so it isn't part of the key.
 */
function reuseKey(textHash: string, headingPath: string[]): string {
  return `${textHash}\u0000${headingPath.join('\u001f')}`;
}

/**
 * Vectors already computed for this document's other versions by the same model, so a new
 * version only pays for the chunks that changed.
 */
async function reusableVectors(
  db: Database,
  job: IngestDocumentJob,
  model: string,
): Promise<Map<string, number[]>> {
  const rows = await inTenant(db, job, (tx) =>
    tx
      .select({
        textHash: chunksTable.textHash,
        headingPath: chunksTable.headingPath,
        embedding: chunksTable.embedding,
      })
      .from(chunksTable)
      .where(
        and(
          eq(chunksTable.documentId, job.documentId),
          ne(chunksTable.versionId, job.versionId),
          eq(chunksTable.embeddingModel, model),
        ),
      ),
  );
  return new Map(rows.map((row) => [reuseKey(row.textHash, row.headingPath), row.embedding]));
}

/**
 * Writes the chunks with their embeddings and the document's sharing, then marks the version
 * ready, all in one transaction: search sees either the whole version or none of it. Chunks
 * left by an earlier attempt are replaced, so a retry never duplicates them.
 */
async function writeChunks(
  db: Database,
  job: IngestDocumentJob,
  model: string,
  chunks: DocumentChunk[],
  vectors: number[][],
): Promise<'written' | 'gone'> {
  return inTenant(db, job, async (tx) => {
    // Locks the document first, like a sharing change and the ACL copy do: a sharing change
    // waits for these chunks (then re-copies onto them), or these chunks get the new sharing.
    await tx
      .select({ id: documents.id })
      .from(documents)
      .where(eq(documents.id, job.documentId))
      .for('update');
    // Locks the version so a concurrent delete or retry waits for this write.
    const [version] = await tx
      .select({ version: documentVersions.version })
      .from(documentVersions)
      .where(eq(documentVersions.id, job.versionId))
      .for('update');
    if (!version) return 'gone';

    const acl = await tx
      .select({
        principalType: documentAcl.principalType,
        groupId: documentAcl.groupId,
        userId: documentAcl.userId,
      })
      .from(documentAcl)
      .where(eq(documentAcl.documentId, job.documentId));
    const allowedPrincipals = aclToPrincipals(acl as AclEntry[]);
    if (allowedPrincipals.length === 0) throw new IndexingError(NOT_SHARED);

    await tx.delete(chunksTable).where(eq(chunksTable.versionId, job.versionId));
    for (let i = 0; i < chunks.length; i += INSERT_BATCH) {
      await tx.insert(chunksTable).values(
        chunks.slice(i, i + INSERT_BATCH).map((chunk, j) => ({
          tenantId: job.tenantId,
          documentId: job.documentId,
          versionId: job.versionId,
          chunkIndex: chunk.index,
          text: chunk.text,
          textHash: chunk.textHash,
          tokenCount: chunk.tokenCount,
          pageStart: chunk.pageStart,
          pageEnd: chunk.pageEnd,
          headingPath: chunk.headingPath,
          charStart: chunk.charStart,
          charEnd: chunk.charEnd,
          embedding: vectors[i + j] ?? [],
          embeddingModel: model,
          allowedPrincipals,
        })),
      );
    }

    await tx
      .update(documentVersions)
      .set({ status: 'ready', error: null, indexedAt: new Date() })
      .where(eq(documentVersions.id, job.versionId));
    // The newest ready version becomes current; an older one finishing late doesn't replace it.
    await tx
      .update(documents)
      .set({ currentVersionId: job.versionId, updatedAt: new Date() })
      .where(
        and(
          eq(documents.id, job.documentId),
          sql`(${documents.currentVersionId} is null or ${version.version} > (
            select v.version from document_versions v where v.id = ${documents.currentVersionId}
          ))`,
        ),
      );
    return 'written';
  });
}

export const EXHAUSTED_MESSAGE = 'Indexing failed after several attempts. Try again later.';

/**
 * Marks a version failed after its job used up every attempt. Versions that already failed
 * with their own message, or finished, are left as they are.
 */
export async function markExhausted(db: Database, rawPayload: unknown): Promise<void> {
  await runTenantJob(db, ingestDocumentJobSchema, rawPayload, (tx, job) =>
    tx
      .update(documentVersions)
      .set({ status: 'failed', error: EXHAUSTED_MESSAGE })
      .where(
        and(
          eq(documentVersions.id, job.versionId),
          sql`${documentVersions.status} in ('queued', 'parsing', 'embedding')`,
        ),
      ),
  );
}

/**
 * One `ingest-document` job: claim the version, read and parse the file, chunk it, embed the
 * chunks (metered, within the workspace's cost limit) and write them. Problems retrying can't
 * fix (an unreadable file, the cost limit, no embedding provider) fail the version with a
 * message for the user and stop; anything else (storage, database, provider outage) is thrown
 * as is, so BullMQ retries the job.
 */
export async function processIngestJob(
  deps: IngestionDeps,
  rawPayload: unknown,
): Promise<IngestOutcome> {
  const claim = await claimVersion(deps.db, rawPayload);
  if ('skip' in claim) return { status: 'skipped', reason: claim.skip };
  const { job, version } = claim;

  const fail = async (code: string, message: string): Promise<never> => {
    await setStatus(deps.db, job, 'failed', message);
    throw new UnrecoverableError(`${code}: ${message}`);
  };

  const progress = async (stage: IngestProgress['stage'], percent: number) => {
    await deps.onProgress?.({ stage, percent: Math.round(percent) });
  };

  await progress('parsing', 5);
  const bytes = await deps.reader.read(version.s3Key);
  let parsed: Awaited<ReturnType<typeof parseFile>>;
  try {
    parsed = await parseFile({ fileName: version.fileName, mimeType: version.mimeType, bytes });
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    return fail(error.code, error.message);
  }
  await progress('chunking', 15);
  const chunks = chunkDocument(parsed, deps.chunking ?? DEFAULT_CHUNKING);

  const embedder = deps.embedder;
  if (!embedder) return fail('NOT_CONFIGURED', NOT_CONFIGURED);
  await setStatus(deps.db, job, 'embedding');
  await progress('embedding', 20);

  const reusable = await reusableVectors(deps.db, job, embedder.model);
  const vectors: (number[] | undefined)[] = chunks.map((chunk) =>
    reusable.get(reuseKey(chunk.textHash, chunk.headingPath)),
  );
  const missing = chunks.filter((_, i) => vectors[i] === undefined);

  try {
    const embedded = await embedForTenant(
      deps.db,
      embedder,
      {
        tenantId: job.tenantId,
        userId: job.actorUserId,
        // Indexing counts toward the workspace limit only, never the uploader's own.
        limits: deps.limits,
        operation: 'ingest.embed',
        metadata: { documentId: job.documentId, versionId: job.versionId },
        onBatch: (done, total) => progress('embedding', 20 + (70 * done) / total),
      },
      missing.map((chunk) => {
        const text = embeddingInput(chunk, version.title);
        return { text, tokens: countTokens(text) };
      }),
    );
    if (embedded.length !== missing.length) {
      throw new Error(`Expected ${missing.length} embeddings, got ${embedded.length}`);
    }
    let next = 0;
    const allVectors = vectors.map((vector) => vector ?? embedded[next++] ?? []);

    await progress('writing', 95);
    const written = await writeChunks(deps.db, job, embedder.model, chunks, allVectors);
    if (written === 'gone') return { status: 'skipped', reason: 'version was deleted' };
  } catch (error) {
    if (error instanceof CostLimitExceededError) return fail('COST_LIMIT', error.message);
    if (error instanceof IndexingError) return fail('NOT_SHARED', error.message);
    throw error;
  }

  return {
    status: 'ready',
    characters: parsed.text.length,
    pages: parsed.pages?.length ?? null,
    headings: parsed.headings.length,
    chunks: chunks.length,
    embedded: missing.length,
    reused: chunks.length - missing.length,
  };
}
