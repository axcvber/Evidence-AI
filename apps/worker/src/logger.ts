import { AsyncLocalStorage } from 'node:async_hooks';
import { ConsoleLogger, type LoggerService } from '@nestjs/common';
import { type Job, type Processor, Worker, type WorkerOptions } from 'bullmq';

/** What every log line written while running a job carries. */
export const jobContext = new AsyncLocalStorage<{ queue: string; jobId: string }>();

type JsonOptions = Parameters<ConsoleLogger['getJsonLogObject']>[1];

/**
 * One JSON object per line (read in Dokploy): Nest's JSON mode plus the queue and job id of the
 * job being run, so every line of one job can be found. Never log document text or questions.
 */
export class JsonLogger extends ConsoleLogger {
  constructor() {
    super({ json: true, colors: false });
  }

  protected override getJsonLogObject(message: unknown, options: JsonOptions) {
    const job = jobContext.getStore();
    return { ...super.getJsonLogObject(message, options), ...job };
  }
}

/** The worker's logger: JSON in production, Nest's readable format elsewhere (LOG_FORMAT). */
export function createLogger(format: 'json' | 'pretty'): LoggerService {
  return format === 'json' ? new JsonLogger() : new ConsoleLogger();
}

/** A BullMQ worker whose jobs each run in their own log context (queue and job id). */
export class LoggedWorker<T = unknown, R = unknown> extends Worker<T, R> {
  constructor(queue: string, processor: Processor<T, R>, options: WorkerOptions) {
    super(
      queue,
      (job: Job<T, R>, token?: string) =>
        jobContext.run({ queue, jobId: job.id ?? '?' }, () => processor(job, token)),
      options,
    );
  }
}
