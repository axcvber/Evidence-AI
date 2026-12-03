import { missingUsageLimits, parseEnv, serverEnvSchema } from '@evidence/shared';
import { z } from 'zod';

export const workerEnvSchema = serverEnvSchema
  .extend({
    // BullMQ queues live in Redis under this prefix; it must match the API's QUEUE_PREFIX.
    QUEUE_PREFIX: z.string().min(1).default('evidence:queue'),
    // Ingestion jobs this process runs at once.
    INGESTION_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
    // Chunk sizes in tokens (cl100k_base). Changing them only affects documents indexed after.
    CHUNK_MIN_TOKENS: z.coerce.number().int().min(1).default(400),
    CHUNK_MAX_TOKENS: z.coerce.number().int().min(1).max(8000).default(800),
    CHUNK_OVERLAP_TOKENS: z.coerce.number().int().min(0).default(60),
    // Embeddings (text-embedding-3-small). Without it, outside production, documents fail with
    // "indexing isn't configured" instead of being indexed.
    OPENAI_API_KEY: z.string().startsWith('sk-').optional(),
  })
  .refine((env) => env.CHUNK_MIN_TOKENS <= env.CHUNK_MAX_TOKENS, {
    path: ['CHUNK_MIN_TOKENS'],
    message: 'Must not exceed CHUNK_MAX_TOKENS',
  })
  .refine((env) => env.NODE_ENV !== 'production' || env.OPENAI_API_KEY, {
    path: ['OPENAI_API_KEY'],
    message: 'Required in production',
  })
  .refine((env) => env.CHUNK_OVERLAP_TOKENS < env.CHUNK_MAX_TOKENS / 2, {
    path: ['CHUNK_OVERLAP_TOKENS'],
    message: 'Must be less than half of CHUNK_MAX_TOKENS',
  })
  .superRefine((env, ctx) => {
    for (const name of missingUsageLimits(env)) {
      ctx.addIssue({ code: 'custom', path: [name], message: 'Required in production' });
    }
  });

export type WorkerEnv = z.output<typeof workerEnvSchema>;

export function loadWorkerEnv(source: NodeJS.ProcessEnv = process.env): WorkerEnv {
  return parseEnv(workerEnvSchema, source);
}
