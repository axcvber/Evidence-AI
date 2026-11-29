import { parseEnv, serverEnvSchema } from '@evidence/shared';
import { z } from 'zod';

export const workerEnvSchema = serverEnvSchema.extend({
  // BullMQ queues live in Redis under this prefix; it must match the API's QUEUE_PREFIX.
  QUEUE_PREFIX: z.string().min(1).default('evidence:queue'),
  // Ingestion jobs this process runs at once.
  INGESTION_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
});

export type WorkerEnv = z.output<typeof workerEnvSchema>;

export function loadWorkerEnv(source: NodeJS.ProcessEnv = process.env): WorkerEnv {
  return parseEnv(workerEnvSchema, source);
}
