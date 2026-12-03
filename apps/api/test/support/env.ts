import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from '@evidence/shared';
import { z } from 'zod';
import { ApiEnv, apiEnvSchema } from '../../src/env.js';

// This app's own env file (apps/api/.env); CI provides the variables directly instead.
const envFile = path.resolve(import.meta.dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });

export const testEnv = parseEnv(
  z.object({
    TEST_DATABASE_URL: postgresUrl,
    TEST_DATABASE_OWNER_URL: postgresUrl,
    TEST_AUTH_DATABASE_URL: postgresUrl,
    TEST_REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    // Uploads go to the real MinIO started by `pnpm infra:up` (the same bucket as dev; keys
    // start with the test workspace's id).
    S3_ENDPOINT: z.url(),
    S3_REGION: z.string().min(1),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
  }),
  process.env,
);

export const TEST_WEB_ORIGIN = 'http://localhost:3000';

/** A complete API env for tests: real test databases, Redis and MinIO; placeholders for the rest. */
export function testApiEnv(overrides: Partial<Record<string, string>> = {}): ApiEnv {
  return parseEnv(apiEnvSchema, {
    NODE_ENV: 'test',
    DATABASE_URL: testEnv.TEST_DATABASE_URL,
    AUTH_DATABASE_URL: testEnv.TEST_AUTH_DATABASE_URL,
    REDIS_URL: testEnv.TEST_REDIS_URL,
    // Each test app gets its own key space so test files never see each other's sessions.
    AUTH_REDIS_KEY_PREFIX: `evidence:test:${randomUUID()}:`,
    REDIS_KEY_PREFIX: `evidence:test:${randomUUID()}:`,
    QUEUE_PREFIX: `evidence:test:${randomUUID()}:queue`,
    S3_ENDPOINT: testEnv.S3_ENDPOINT,
    S3_REGION: testEnv.S3_REGION,
    S3_BUCKET: testEnv.S3_BUCKET,
    S3_ACCESS_KEY_ID: testEnv.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: testEnv.S3_SECRET_ACCESS_KEY,
    S3_FORCE_PATH_STYLE: 'true',
    LANGFUSE_BASE_URL: 'http://localhost:3100',
    LANGFUSE_PUBLIC_KEY: 'pk-lf-test',
    LANGFUSE_SECRET_KEY: 'sk-lf-test',
    BETTER_AUTH_URL: TEST_WEB_ORIGIN,
    BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters-long',
    EMAIL_FROM: 'Evidence AI <test@evidence.local>',
    ...overrides,
  });
}
