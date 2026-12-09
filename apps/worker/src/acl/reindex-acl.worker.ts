import type { Database } from '@evidence/db';
import { DOCUMENT_ACL_QUEUE, REINDEX_ACL_JOB } from '@evidence/shared';
import { Logger } from '@nestjs/common';
import { Worker } from 'bullmq';
import { LoggedWorker } from '../logger.js';
import type { Redis } from 'ioredis';
import { processReindexAcl } from './reindex-acl.processor.js';

export interface ReindexAclWorkerOptions {
  connection: Redis;
  /** Must match the API's QUEUE_PREFIX. */
  prefix: string;
  concurrency: number;
}

/**
 * Consumes the queue the API fills when a document's sharing changes
 * (DocumentsService.updateSharing). A job that fails for good leaves the document hidden from
 * search (fail closed) until the maintenance sweep queues it again.
 */
export function createReindexAclWorker(
  db: Database,
  options: ReindexAclWorkerOptions,
  logger = new Logger('DocumentAcl'),
): Worker {
  const worker = new LoggedWorker(
    DOCUMENT_ACL_QUEUE,
    async (job) => {
      if (job.name !== REINDEX_ACL_JOB) throw new Error(`Unknown job ${job.name}`);
      const outcome = await processReindexAcl(db, job.data);
      logger.log(
        outcome.status === 'reindexed'
          ? `Job ${job.id ?? '?'}: sharing copied onto ${outcome.chunks} chunk(s)`
          : `Job ${job.id ?? '?'} skipped: ${outcome.reason}`,
      );
      return outcome;
    },
    { connection: options.connection, prefix: options.prefix, concurrency: options.concurrency },
  );
  worker.on('failed', (job, error) => {
    logger.warn(
      `Job ${job?.id ?? '?'} failed (attempt ${job?.attemptsMade ?? '?'}): ${error.message}`,
    );
  });
  return worker;
}
