import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createDb } from '@evidence/db';
import { CORPUS, CORPUS_SOURCE, fetchCorpus, handbookEvalSet } from '@evidence/evals';
import {
  DOCUMENT_ACL_QUEUE,
  INGEST_JOB_OPTIONS,
  INGESTION_QUEUE,
  inProgressStatuses,
  REINDEX_ACL_JOB_OPTIONS,
  ROUTES,
} from '@evidence/shared';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { ApiEnv, loadApiEnv } from '../env.js';
import { createRedisClient } from '../redis/redis.module.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { DEMO_PEOPLE, DEMO_WORKSPACE, demoStatus, seedDemo } from './demo/demo-seed.js';
import { createSeedAuth } from './seed-accounts.js';

// pnpm db:seed [--wait] [--limit N]
//
// Creates the demo workspace and uploads the corpus (GitLab handbook pages, downloaded once
// into .cache/corpus). The worker indexes it; --wait follows until it's done and exits 1 if
// any document failed. Run it again any time: unchanged files are skipped.

const DEV_PASSWORD = 'evidence-demo-password';
const POLL_MS = 5_000;

export function demoPassword(env: Pick<ApiEnv, 'NODE_ENV' | 'DEMO_SEED_PASSWORD'>): string {
  if (env.DEMO_SEED_PASSWORD) return env.DEMO_SEED_PASSWORD;
  if (env.NODE_ENV === 'production') {
    throw new Error('Set DEMO_SEED_PASSWORD to seed the demo workspace in production');
  }
  return DEV_PASSWORD;
}

function parseArgs(argv: string[]): { wait: boolean; limit: number | undefined } {
  const limitAt = argv.indexOf('--limit');
  const limit = limitAt >= 0 ? Number(argv[limitAt + 1]) : undefined;
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    throw new Error('--limit takes a positive whole number');
  }
  return { wait: argv.includes('--wait'), limit };
}

/** The monorepo root (where pnpm-workspace.yaml is), so the cache is shared by every app. */
export function repoRoot(): string {
  let dir = process.cwd();
  while (!existsSync(join(dir, 'pnpm-workspace.yaml'))) {
    const parent = dirname(dir);
    if (parent === dir) return process.cwd();
    dir = parent;
  }
  return dir;
}

async function main(): Promise<void> {
  const env = loadApiEnv();
  const options = parseArgs(process.argv.slice(2));
  const password = demoPassword(env);

  const cacheDir = resolve(repoRoot(), '.cache/corpus');
  console.log(`Corpus: ${CORPUS_SOURCE.repository} @ ${CORPUS_SOURCE.commit.slice(0, 8)}`);
  const corpus = await fetchCorpus({
    cacheDir,
    entries: CORPUS.slice(0, options.limit),
    onProgress: (done, total) => process.stdout.write(`\r  read ${String(done)}/${String(total)}`),
  });
  process.stdout.write('\n');

  const app = createDb(env.DATABASE_URL, { max: 4 });
  const authConnection = createDb(env.AUTH_DATABASE_URL, { max: 2 });
  const redis = createRedisClient(env.REDIS_URL);
  const queueConnection = new Redis(env.REDIS_URL);
  const ingestion = new Queue(INGESTION_QUEUE, {
    connection: queueConnection,
    prefix: env.QUEUE_PREFIX,
    defaultJobOptions: INGEST_JOB_OPTIONS,
  });
  const documentAcl = new Queue(DOCUMENT_ACL_QUEUE, {
    connection: queueConnection,
    prefix: env.QUEUE_PREFIX,
    defaultJobOptions: REINDEX_ACL_JOB_OPTIONS,
  });
  const storage = new ObjectStorage({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  });

  try {
    const result = await seedDemo(
      {
        auth: createSeedAuth(env, authConnection.db, redis),
        authDb: authConnection.db,
        db: app.db,
        storage,
        ingestion,
        documentAcl,
      },
      corpus.map((file) => ({
        collection: file.entry.collection,
        sharing: file.entry.sharing,
        title: file.title,
        fileName: file.fileName,
        body: file.body,
      })),
      password,
      {
        evalSet: handbookEvalSet(),
        onFile: (done, total) =>
          process.stdout.write(`\r  uploaded ${String(done)}/${String(total)}`),
      },
    );
    process.stdout.write('\n');
    const { counts } = result;
    console.log(
      `${String(counts.added)} added, ${String(counts.unchanged)} unchanged, ` +
        `${String(counts['new-version'])} new versions, ${String(counts.retried)} retried, ` +
        `${String(counts.skipped)} skipped`,
    );
    for (const { title, reason } of result.skipped) console.log(`  skipped "${title}": ${reason}`);
    if (result.evalSet?.imported) console.log('Eval set imported');
    else if (result.evalSet) {
      console.log(
        `Eval set already there: ${String(result.evalSet.casesAdded)} new case(s) appended ` +
          '(edited cases are not updated; DELETE /api/eval-sets/:id to import it again)',
      );
    }

    console.log(
      `\nDemo workspace "${DEMO_WORKSPACE.name}" at ${env.BETTER_AUTH_URL}${ROUTES.LOGIN}`,
    );
    console.table([
      { email: DEMO_PEOPLE.admin.email, role: 'owner', groups: '—' },
      { email: DEMO_PEOPLE.hr.email, role: 'editor', groups: 'HR' },
      { email: DEMO_PEOPLE.engineering.email, role: 'editor', groups: 'Engineering' },
    ]);
    if (!env.DEMO_SEED_PASSWORD) console.log(`Password: ${password}`);

    if (options.wait) await waitForIndexing(app.db, result.tenantId);
  } finally {
    await Promise.all([ingestion.close(), documentAcl.close()]);
    await queueConnection.quit();
    redis.disconnect();
    storage.destroy();
    await app.pool.end();
    await authConnection.pool.end();
  }
}

/** Polls until no document is still being indexed; fails the run if any failed. */
export async function waitForIndexing(db: Parameters<typeof demoStatus>[0], tenantId: string) {
  console.log('\nWaiting for the worker to index the corpus (is it running?)…');
  for (;;) {
    const status = await demoStatus(db, tenantId);
    const busy = inProgressStatuses.reduce((sum, s) => sum + (status.counts[s] ?? 0), 0);
    process.stdout.write(
      `\r  ready ${String(status.counts.ready ?? 0)} · in progress ${String(busy)} · failed ${String(status.counts.failed ?? 0)}   `,
    );
    if (busy === 0) {
      process.stdout.write('\n');
      for (const { title, error } of status.failed)
        console.log(`  failed "${title}": ${error ?? ''}`);
      if (status.failed.length > 0) process.exitCode = 1;
      else console.log('Every document is indexed.');
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

// Only when run as a script (tests import demoPassword).
if (process.argv[1]?.endsWith('seed-demo.js')) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
