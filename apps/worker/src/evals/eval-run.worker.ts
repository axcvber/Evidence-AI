import type { RunEvalDeps } from '@evidence/evals';
import { runEval } from '@evidence/evals';
import { EVAL_RUNS_QUEUE, RUN_EVAL_JOB, runEvalJobSchema } from '@evidence/shared';
import { Logger } from '@nestjs/common';
import { Worker } from 'bullmq';
import { LoggedWorker } from '../logger.js';
import type { Redis } from 'ioredis';

export interface EvalRunWorkerOptions {
  connection: Redis;
  /** Must match the API's QUEUE_PREFIX. */
  prefix: string;
}

/**
 * Runs the eval runs the API queues (POST /eval-sets/:id/runs), one at a time: a run makes
 * many paid calls and some providers rate-limit hard. A run that stops at the usage limit is
 * marked failed and not retried; any other error is retried once, resuming where it stopped.
 */
export function createEvalRunWorker(
  deps: RunEvalDeps,
  options: EvalRunWorkerOptions,
  logger = new Logger('EvalRuns'),
): Worker {
  const worker = new LoggedWorker(
    EVAL_RUNS_QUEUE,
    async (job) => {
      if (job.name !== RUN_EVAL_JOB) throw new Error(`Unknown job ${job.name}`);
      // Jobs come from Redis: an edge, validated like any request.
      const payload = runEvalJobSchema.parse(job.data);
      const outcome = await runEval(
        {
          ...deps,
          onProgress: (done, total) => {
            void job.updateProgress({ done, total });
          },
        },
        { tenantId: payload.tenantId, runId: payload.runId },
      );
      const overall = outcome.metrics.overall;
      logger.log(
        `Run ${payload.runId} ${outcome.status}: ${String(overall.cases)} case(s), ` +
          `$${overall.costUsd.toFixed(4)}${outcome.error ? ` (${outcome.error})` : ''}`,
      );
      return { status: outcome.status };
    },
    { connection: options.connection, prefix: options.prefix, concurrency: 1 },
  );
  worker.on('failed', (job, error) => {
    logger.warn(
      `Run ${job?.id ?? '?'} failed (attempt ${job?.attemptsMade ?? '?'}): ${error.message}`,
    );
  });
  return worker;
}
