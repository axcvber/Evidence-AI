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
