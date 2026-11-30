import { INGEST_DOCUMENT_JOB, INGESTION_QUEUE } from '@evidence/shared';
import { Logger } from '@nestjs/common';
import { Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { IngestionDeps, processIngestJob } from './ingestion.processor.js';

export interface IngestionWorkerOptions {
  connection: Redis;
  /** Must match the API's QUEUE_PREFIX. */
  prefix: string;
  concurrency: number;
}

/** Consumes the ingestion queue the API fills (see DocumentsService.create). */
export function createIngestionWorker(
  deps: IngestionDeps,
  options: IngestionWorkerOptions,
  logger = new Logger('Ingestion'),
): Worker {
  const worker = new Worker(
    INGESTION_QUEUE,
    async (job) => {
      if (job.name !== INGEST_DOCUMENT_JOB) throw new Error(`Unknown job ${job.name}`);
      const outcome = await processIngestJob(deps, job.data);
      if (outcome.status === 'skipped') {
        logger.log(`Job ${job.id ?? '?'} skipped: ${outcome.reason}`);
      } else {
        logger.log(
          `Job ${job.id ?? '?'} ready: ${outcome.characters} characters, ` +
            `${outcome.pages ?? 'no'} pages, ${outcome.headings} headings, ${outcome.chunks} chunks`,
        );
      }
      return outcome;
    },
    { connection: options.connection, prefix: options.prefix, concurrency: options.concurrency },
  );
  worker.on('failed', (job, error) => {
    logger.warn(`Job ${job?.id ?? '?'} failed: ${error.message}`);
  });
  return worker;
}
