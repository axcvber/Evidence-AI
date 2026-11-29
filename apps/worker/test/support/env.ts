import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from '@evidence/shared';
import { z } from 'zod';

// This app's own env file (apps/<app>/.env); CI provides the variables directly instead.
const envFile = path.resolve(import.meta.dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });

export const testEnv = parseEnv(
  z.object({
    TEST_DATABASE_URL: postgresUrl,
    TEST_DATABASE_OWNER_URL: postgresUrl,
    TEST_REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    // Files are read from the real MinIO started by `pnpm infra:up`.
    S3_ENDPOINT: z.url(),
    S3_REGION: z.string().min(1),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
  }),
  process.env,
);
