import { parseEnv } from '@evidence/shared';
import { z } from 'zod';
import { migrateDatabase } from './migrate.js';

// The release step of a deploy (`migrate` in infra/dokploy/docker-compose.yml): applies pending
// migrations as evidence_owner before the new API starts. drizzle-kit stays a development tool;
// this continues the same history (schema `drizzle`, table `__drizzle_migrations`).
const env = parseEnv(
  z.object({ DATABASE_OWNER_URL: z.url({ protocol: /^postgres(ql)?$/ }) }),
  process.env,
);

await migrateDatabase(env.DATABASE_OWNER_URL);
console.log('Migrations applied');
