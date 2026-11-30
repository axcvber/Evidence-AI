import { Database, staleQueuedVersions } from '@evidence/db';
import { INGEST_DOCUMENT_JOB, INGEST_JOB_OPTIONS, IngestDocumentJob } from '@evidence/shared';
import type { Queue } from 'bullmq';

export const SWEEP_JOB = 'sweep-stale-versions';
export const SWEEP_EVERY_MS = 5 * 60 * 1000;

export interface SweepOptions {
  /** A version queued longer than this most likely never got its job. */
  olderThanMinutes: number;
  maxVersions: number;
}

export const DEFAULT_SWEEP: SweepOptions = { olderThanMinutes: 10, maxVersions: 500 };

/**
 * Re-queues versions stuck in `queued`. The API enqueues after its transaction commits, so a
 * failed enqueue (Redis down at that moment) leaves the version queued with no job. A version
 * whose job still exists (waiting, delayed or running) is left alone; job ids are version ids.
 * Returns how many jobs were added.
 */
export async function sweepStaleVersions(
  db: Database,
  ingestion: Queue,
  options: SweepOptions = DEFAULT_SWEEP,
): Promise<number> {
  const stale = await staleQueuedVersions(db, options.olderThanMinutes, options.maxVersions);
  let added = 0;
  for (const version of stale) {
    if (await ingestion.getJob(version.versionId)) continue;
    const payload: IngestDocumentJob = {
      tenantId: version.tenantId,
      documentId: version.documentId,
      versionId: version.versionId,
    };
    await ingestion.add(INGEST_DOCUMENT_JOB, payload, {
      ...INGEST_JOB_OPTIONS,
      jobId: version.versionId,
    });
    added++;
  }
  return added;
}
