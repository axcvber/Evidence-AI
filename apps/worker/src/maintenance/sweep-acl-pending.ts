import { Database, staleAclPendingDocuments } from '@evidence/db';
import { REINDEX_ACL_JOB, REINDEX_ACL_JOB_OPTIONS, ReindexAclJob } from '@evidence/shared';
import type { Queue } from 'bullmq';

export interface AclSweepOptions {
  /** A sharing change pending longer than this lost its job, or its job kept failing. */
  olderThanMinutes: number;
  maxDocuments: number;
}

export const DEFAULT_ACL_SWEEP: AclSweepOptions = { olderThanMinutes: 2, maxDocuments: 500 };

/**
 * Queues the ACL copy again for documents whose sharing change hasn't reached their chunks.
 * They stay hidden from search meanwhile (fail closed); this brings them back. Jobs are
 * idempotent, so one still waiting in the queue being duplicated does no harm.
 * Returns how many jobs were added.
 */
export async function sweepAclPending(
  db: Database,
  queue: Queue,
  options: AclSweepOptions = DEFAULT_ACL_SWEEP,
): Promise<number> {
  const stale = await staleAclPendingDocuments(db, options.olderThanMinutes, options.maxDocuments);
  for (const document of stale) {
    const payload: ReindexAclJob = { tenantId: document.tenantId, documentId: document.documentId };
    await queue.add(REINDEX_ACL_JOB, payload, REINDEX_ACL_JOB_OPTIONS);
  }
  return stale.length;
}
