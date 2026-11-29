import { Database, documentVersions, withTenantContext } from '@evidence/db';
import { IngestDocumentJob, ingestDocumentJobSchema } from '@evidence/shared';
import { UnrecoverableError } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import type { ObjectReader } from '../storage/object-reader.js';
import { runTenantJob } from '../tenancy/run-tenant-job.js';
import { chunkDocument, ChunkingOptions, DEFAULT_CHUNKING } from './chunking/chunk-document.js';
import { parseFile } from './parsing/parse.js';
import { ParseError } from './parsing/parse-error.js';

export interface IngestionDeps {
  db: Database;
  reader: Pick<ObjectReader, 'read'>;
  chunking?: ChunkingOptions;
}

export type IngestOutcome =
  | {
      status: 'chunked';
      characters: number;
      pages: number | null;
      headings: number;
      chunks: number;
    }
  | { status: 'skipped'; reason: string };

interface VersionToIngest {
  s3Key: string;
  fileName: string;
  mimeType: string;
}

type Claim = { job: IngestDocumentJob; version: VersionToIngest } | { skip: string };

/**
 * Marks the version `parsing` in its own short transaction, so the UI shows progress while the
 * work runs. Only queued versions (or parsing ones, on a retry) are taken: a finished, failed
 * or deleted version means the job has nothing left to do. RLS limits the lookup to the job's
 * tenant, so a job naming another tenant's version finds nothing.
 */
function claimVersion(db: Database, rawPayload: unknown): Promise<Claim> {
  return runTenantJob(db, ingestDocumentJobSchema, rawPayload, async (tx, job) => {
    const [version] = await tx
      .select({
        status: documentVersions.status,
        s3Key: documentVersions.s3Key,
        fileName: documentVersions.fileName,
        mimeType: documentVersions.mimeType,
      })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.id, job.versionId),
          eq(documentVersions.documentId, job.documentId),
        ),
      );
    if (!version) return { skip: 'version not found' };
    if (version.status !== 'queued' && version.status !== 'parsing') {
      return { skip: `version is ${version.status}` };
    }
    await tx
      .update(documentVersions)
      .set({ status: 'parsing', error: null })
      .where(eq(documentVersions.id, job.versionId));
    return { job, version };
  });
}

async function markFailed(db: Database, job: IngestDocumentJob, message: string): Promise<void> {
  await withTenantContext(db, { tenantId: job.tenantId, userId: job.actorUserId }, (tx) =>
    tx
      .update(documentVersions)
      .set({ status: 'failed', error: message })
      .where(eq(documentVersions.id, job.versionId)),
  );
}

/**
 * One `ingest-document` job: claim the version, read the file, extract its text and split it
 * into chunks. A file that can't be parsed fails the version with a message for the user and
 * is not retried; anything else (storage, database) is thrown as is, so BullMQ retries it.
 * Embedding and writing the chunks (2.5) continue from here.
 */
export async function processIngestJob(
  deps: IngestionDeps,
  rawPayload: unknown,
): Promise<IngestOutcome> {
  const claim = await claimVersion(deps.db, rawPayload);
  if ('skip' in claim) return { status: 'skipped', reason: claim.skip };
  const { job, version } = claim;

  const bytes = await deps.reader.read(version.s3Key);
  let parsed: Awaited<ReturnType<typeof parseFile>>;
  try {
    parsed = await parseFile({ fileName: version.fileName, mimeType: version.mimeType, bytes });
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    await markFailed(deps.db, job, error.message);
    throw new UnrecoverableError(`${error.code}: ${error.message}`);
  }

  const chunks = chunkDocument(parsed, deps.chunking ?? DEFAULT_CHUNKING);
  return {
    status: 'chunked',
    characters: parsed.text.length,
    pages: parsed.pages?.length ?? null,
    headings: parsed.headings.length,
    chunks: chunks.length,
  };
}
