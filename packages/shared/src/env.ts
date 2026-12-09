import { z } from 'zod';

export class EnvValidationError extends Error {
  override readonly name = 'EnvValidationError';
}

/**
 * Validates environment variables against a Zod schema and throws one error listing every
 * problem. Only variable names and Zod messages are reported, never values, so secrets
 * don't end up in logs.
 */
export function parseEnv<T extends z.ZodType>(
  schema: T,
  source: Record<string, string | undefined>,
): z.output<T> {
  const result = schema.safeParse(source);
  if (result.success) return result.data;

  const lines = result.error.issues.map(
    (issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`,
  );
  throw new EnvValidationError(`Invalid environment variables:\n${lines.join('\n')}`);
}

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });
const redisUrl = z.url({ protocol: /^rediss?$/ });
const httpUrl = z.url({ protocol: /^https?$/ });
/** USD per month; an empty value counts as unset (no limit). */
const monthlyUsd = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.coerce.number().positive().max(100_000).optional(),
);

/** Variables shared by every server-side process (API and worker). */
export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: postgresUrl,
  REDIS_URL: redisUrl,
  S3_ENDPOINT: httpUrl.optional(),
  S3_REGION: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: z.stringbool().default(false),
  LANGFUSE_BASE_URL: httpUrl,
  LANGFUSE_PUBLIC_KEY: z.string().startsWith('pk-lf-'),
  LANGFUSE_SECRET_KEY: z.string().startsWith('sk-lf-'),
  // Traces of AI calls go to Langfuse unless this is false (e2e turns it off).
  LANGFUSE_ENABLED: z.stringbool().optional(),
  // Log lines: one JSON object per line (production default, read in Dokploy) or Nest's
  // readable format (default elsewhere).
  LOG_FORMAT: z.enum(['json', 'pretty']).optional(),
  // Monthly AI usage limits in USD (calendar month, UTC), the same for every workspace and
  // every member; set them identically for the API and the worker. Only deploy config sets
  // them: the app has no way to change a limit. Unset means no limit, which only development
  // and tests allow; production requires both.
  MONTHLY_USAGE_LIMIT_USD: monthlyUsd,
  MEMBER_MONTHLY_USAGE_LIMIT_USD: monthlyUsd,
});

export type ServerEnv = z.output<typeof serverEnvSchema>;

type UsageLimitEnv = Pick<
  ServerEnv,
  'NODE_ENV' | 'MONTHLY_USAGE_LIMIT_USD' | 'MEMBER_MONTHLY_USAGE_LIMIT_USD'
>;

/** The usage limit variables production is missing (none may be). */
export function missingUsageLimits(env: UsageLimitEnv): string[] {
  if (env.NODE_ENV !== 'production') return [];
  return (['MONTHLY_USAGE_LIMIT_USD', 'MEMBER_MONTHLY_USAGE_LIMIT_USD'] as const).filter(
    (name) => env[name] === undefined,
  );
}

/** The usage limits for `packages/ai` (`UsageLimits`): null means no limit. */
export function usageLimitsFromEnv(env: UsageLimitEnv): {
  workspaceMonthlyUsd: number | null;
  memberMonthlyUsd: number | null;
} {
  return {
    workspaceMonthlyUsd: env.MONTHLY_USAGE_LIMIT_USD ?? null,
    memberMonthlyUsd: env.MEMBER_MONTHLY_USAGE_LIMIT_USD ?? null,
  };
}

/** An API key; an empty value counts as unset. */
export const optionalKey = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);

/**
 * The AI providers, shared by the API (search and chat) and the worker (indexing and eval
 * runs), so both build them the same way (`createAiProviders` in packages/ai).
 */
export const aiEnvSchema = z.object({
  // Embeddings (text-embedding-3-small) and OpenAI chat models. Required in production.
  OPENAI_API_KEY: z.string().startsWith('sk-').optional(),
  // `fake`: deterministic hash vectors, no network or cost, for e2e runs and offline
  // development; it takes precedence over OPENAI_API_KEY and is refused in production.
  EMBEDDINGS_PROVIDER: z.enum(['openai', 'fake']).default('openai'),
  // Reranking (step 3.3).
  COHERE_API_KEY: optionalKey,
  // Chat models (step 3.4): a provider is offered only when its key is set.
  GOOGLE_GENERATIVE_AI_API_KEY: optionalKey,
  XAI_API_KEY: optionalKey,
  // `fake`: every chat model answers offline with one canned sentence citing [1] and judges
  // every citation supported (no network or cost); e2e uses it. Refused in production.
  CHAT_PROVIDER: z.enum(['real', 'fake']).default('real'),
  // Answers (step 3.5): when the best reranked passage scores below this, the answer is
  // "not found" without calling a chat model. Only applies when results were reranked.
  // Calibrated on the demo corpus with Cohere rerank-v4.0-pro (2026-12-02): answerable
  // questions scored 0.58-0.97, unanswerable ones 0.25-0.69, so 0.5 never turned away an
  // answerable question and caught 6 of 10 unanswerable ones; the model refuses the rest.
  ANSWER_MIN_RELEVANCE: z.coerce.number().min(0).max(1).default(0.5),
  // cohere | fake | none; defaults to cohere when COHERE_API_KEY is set, else none. Search
  // works without a reranker (hybrid order), so nothing here is required in production.
  RERANKER: z.enum(['cohere', 'fake', 'none']).optional(),
  COHERE_RERANK_MODEL: z.string().min(1).default('rerank-v4.0-pro'),
  // Recorded in usage_events. Trial keys are free (0); set the price of your plan when you
  // move to a production key.
  RERANK_USD_PER_1K_SEARCHES: z.coerce.number().min(0).default(0),
});

export type AiEnv = z.output<typeof aiEnvSchema>;

/** Problems with the AI variables that one field's schema can't see. */
export function aiEnvIssues(
  env: AiEnv & { NODE_ENV: string },
): { path: [keyof AiEnv]; message: string }[] {
  const issues: { path: [keyof AiEnv]; message: string }[] = [];
  const production = env.NODE_ENV === 'production';
  if (production && !env.OPENAI_API_KEY) {
    issues.push({ path: ['OPENAI_API_KEY'], message: 'Required in production' });
  }
  if (production && env.EMBEDDINGS_PROVIDER === 'fake') {
    issues.push({
      path: ['EMBEDDINGS_PROVIDER'],
      message: 'Fake embeddings cannot run in production',
    });
  }
  if (production && env.CHAT_PROVIDER === 'fake') {
    issues.push({ path: ['CHAT_PROVIDER'], message: 'Fake chat models cannot run in production' });
  }
  if (production && env.RERANKER === 'fake') {
    issues.push({ path: ['RERANKER'], message: 'The fake reranker cannot run in production' });
  }
  if (env.RERANKER === 'cohere' && !env.COHERE_API_KEY) {
    issues.push({ path: ['COHERE_API_KEY'], message: 'Required when RERANKER is cohere' });
  }
  return issues;
}

/** Which reranker to use: RERANKER if set, else Cohere when a key is configured. */
export function rerankerKind(
  env: Pick<AiEnv, 'RERANKER' | 'COHERE_API_KEY'>,
): 'cohere' | 'fake' | 'none' {
  return env.RERANKER ?? (env.COHERE_API_KEY ? 'cohere' : 'none');
}

/** JSON logs in production, readable ones elsewhere, unless LOG_FORMAT says otherwise. */
export function logFormat(env: {
  NODE_ENV: 'development' | 'test' | 'production';
  LOG_FORMAT?: 'json' | 'pretty' | undefined;
}): 'json' | 'pretty' {
  return env.LOG_FORMAT ?? (env.NODE_ENV === 'production' ? 'json' : 'pretty');
}
