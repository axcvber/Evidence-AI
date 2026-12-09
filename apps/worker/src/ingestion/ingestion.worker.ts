import { INGEST_DOCUMENT_JOB, INGESTION_QUEUE } from '@evidence/shared';
import { Logger } from '@nestjs/common';
import { withTrace } from '@evidence/ai';
import { Job, Queue, Worker } from 'bullmq';
import { LoggedWorker } from '../logger.js';
import type { Redis } from 'ioredis';
import { IngestionDeps, markExhausted, processIngestJob } from './ingestion.processor.js';

export interface IngestionWorkerOptions {
  connection: Redis;
  /** Must match the API's QUEUE_PREFIX. */
  prefix: string;
  concurrency: number;
  /** Receives every job that failed for good. */
  deadLetter: Queue<DeadLetter>;
}

/** What the dead-letter queue keeps about a job that failed for good. */
export interface DeadLetter {
  queue: string;
  jobName: string;
  payload: unknown;
  error: string;
  attempts: number;
  failedAt: string;
}

/** Unrecoverable errors stop at once; anything else after its last attempt. */
function isFinalFailure(job: Job, error: Error): boolean {
  return error.name === 'UnrecoverableError' || job.attemptsMade >= (job.opts.attempts ?? 1);
}

/** Consumes the ingestion queue the API fills (see DocumentsService.create). */
export function createIngestionWorker(
  deps: IngestionDeps,
  options: IngestionWorkerOptions,
  logger = new Logger('Ingestion'),
): Worker {
  const worker = new LoggedWorker(
    INGESTION_QUEUE,
    async (job) => {
      if (job.name !== INGEST_DOCUMENT_JOB) throw new Error(`Unknown job ${job.name}`);
      // One Langfuse trace per job; the payload is validated inside processIngestJob.
      const data = job.data as { tenantId?: unknown; actorUserId?: unknown; versionId?: unknown };
      const outcome = await withTrace(
        'ingest-document',
        {
          tenantId: typeof data.tenantId === 'string' ? data.tenantId : 'unknown',
          userId: typeof data.actorUserId === 'string' ? data.actorUserId : undefined,
          input: { versionId: data.versionId, attempt: job.attemptsMade + 1 },
        },
        () =>
          processIngestJob(
            { ...deps, onProgress: (progress) => job.updateProgress(progress) },
            job.data,
          ),
        (result) => result,
      );
      if (outcome.status === 'skipped') {
        logger.log(`Job ${job.id ?? '?'} skipped: ${outcome.reason}`);
      } else {
        logger.log(
          `Job ${job.id ?? '?'} ready: ${outcome.characters} characters, ` +
            `${outcome.pages ?? 'no'} pages, ${outcome.headings} headings, ` +
            `${outcome.chunks} chunks (${outcome.embedded} embedded, ${outcome.reused} reused)`,
        );
      }
      return outcome;
    },
    { connection: options.connection, prefix: options.prefix, concurrency: options.concurrency },
  );

  worker.on('failed', (job, error) => {
    if (!job) return;
    const final = isFinalFailure(job, error);
    logger.warn(
      `Job ${job.id ?? '?'} failed (attempt ${job.attemptsMade}${final ? ', final' : ''}): ${error.message}`,
    );
    if (!final) return;
    const letter: DeadLetter = {
      queue: INGESTION_QUEUE,
      jobName: job.name,
      payload: job.data,
      error: error.message,
      attempts: job.attemptsMade,
      failedAt: new Date().toISOString(),
    };
    void Promise.all([
      options.deadLetter.add(job.name, letter, {
        // Unique per failure: a version retried and failing again is recorded again.
        jobId: `${job.id ?? 'job'}_${Date.now()}`,
        removeOnComplete: false,
        removeOnFail: false,
      }),
      markExhausted(deps.db, job.data),
    ]).catch((cause: unknown) => {
      logger.error(
        `Could not dead-letter job ${job.id ?? '?'}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    });
  });
  return worker;
}
