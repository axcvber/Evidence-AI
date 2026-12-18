import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { startTracing } from '@evidence/ai';
import type { Database, DemoPersonaIds } from '@evidence/db';
import { createDb, documents, tenants, users, withTenantContext } from '@evidence/db';
import { CORPUS, fetchCorpus, handbookEvalSet } from '@evidence/evals';
import {
  DOCUMENT_ACL_QUEUE,
  INGEST_JOB_OPTIONS,
  INGESTION_QUEUE,
  REINDEX_ACL_JOB_OPTIONS,
} from '@evidence/shared';
import { NestFactory } from '@nestjs/core';
import { Queue } from 'bullmq';
import { eq, inArray, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { AppModule } from '../app.module.js';
import { TEMPLATE_WORKSPACE, runShowcase } from '../demos/demo-template.js';
import {
  DEMO_PERSONAS,
  DemoDeps,
  DemoError,
  deleteDemo,
  expireDemos,
  findTemplate,
  issueDemo,
  listDemos,
  personaEmail,
  registerTemplate,
  revokeDemo,
} from '../demos/demos.js';
import { ApiEnv, loadApiEnv } from '../env.js';
import { createRedisClient } from '../redis/redis.module.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { demoStatus, seedDemo } from './demo/demo-seed.js';
import { createSeedAuth } from './seed-accounts.js';
import { repoRoot, waitForIndexing } from './seed-demo.js';

// User demo workspaces (PHASES 5.6), from the command line:
//
//   pnpm demo:template [--refresh]            build the template once (real AI calls, ~$0.50)
//   pnpm demo:issue --user "<name>" [--days 2] a demo for someone, copied from the template
//   pnpm demo:revoke --user "<name>"           delete their demo now
//   pnpm demo:list                             every demo, its expiry and this month's spend
//   pnpm demo:expire                           delete expired demos (the API does it daily)
//
// In a deployed container: node dist/scripts/demo.js <command> [options].

const USAGE =
  'Usage: demo template [--refresh] | issue --user "<name>" [--days N] | revoke --user "<name>" | list | expire';

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      user: { type: 'string' },
      days: { type: 'string' },
      refresh: { type: 'boolean', default: false },
    },
  });
  const env = loadApiEnv();
  const app = createDb(env.DATABASE_URL, { max: 4 });
  const authConnection = createDb(env.AUTH_DATABASE_URL, { max: 2 });
  const redis = createRedisClient(env.REDIS_URL);
  const storage = storageFor(env);
  const deps: DemoDeps = {
    db: app.db,
    authDb: authConnection.db,
    auth: createSeedAuth(env, authConnection.db, redis),
    storage,
  };
  try {
    switch (command) {
      case 'template':
        await buildTemplate(env, deps, values.refresh);
        break;
      case 'issue':
        await issue(env, deps, values.user, values.days);
        break;
      case 'revoke':
        if (!values.user) throw new DemoError(USAGE);
        console.log(
          (await revokeDemo(deps, values.user))
            ? `Revoked the demo of ${values.user}: workspace, files, accounts and access code are deleted.`
            : `${values.user} has no demo.`,
        );
        break;
      case 'list':
        await list(deps);
        break;
      case 'expire': {
        const expired = await expireDemos(deps);
        console.log(expired.length > 0 ? `Deleted: ${expired.join(', ')}` : 'No expired demos.');
        break;
      }
      default:
        throw new DemoError(USAGE);
    }
  } finally {
    redis.disconnect();
    storage.destroy();
    await app.pool.end();
    await authConnection.pool.end();
  }
}

async function issue(env: ApiEnv, deps: DemoDeps, user?: string, days?: string) {
  if (!user) throw new DemoError(USAGE);
  const demo = await issueDemo(deps, { user, days: days === undefined ? undefined : Number(days) });
  console.log(`\nDemo for ${demo.user}: "${demo.workspace.name}"`);
  console.log(`  App:         ${env.BETTER_AUTH_URL}`);
  console.log(`  Access code: ${demo.accessCode}`);
  console.log(`  Expires:     ${demo.expiresAt.toUTCString()}`);
  console.table(
    demo.logins.map((login) => ({
      persona: DEMO_PERSONAS[login.persona].name,
      role: DEMO_PERSONAS[login.persona].role,
      group: DEMO_PERSONAS[login.persona].groups,
      email: login.email,
      password: login.password,
    })),
  );
  console.log('Shown once: the passwords and the code are not stored in plain text.');
}

async function list(deps: DemoDeps) {
  const demos = await listDemos(deps);
  if (demos.length === 0) {
    console.log('No demos (and no template yet: pnpm demo:template).');
    return;
  }
  console.table(
    demos.map((demo) => ({
      user: demo.user,
      workspace: demo.workspace,
      status: demo.status,
      created: demo.createdAt.toISOString().slice(0, 16).replace('T', ' '),
      expires: demo.expiresAt?.toISOString().slice(0, 16).replace('T', ' ') ?? '—',
      'spent this month': `$${demo.spentThisMonthUsd.toFixed(4)}`,
    })),
  );
}

/** The template: the demo corpus with its own personas, indexed, then the showcase. */
async function buildTemplate(env: ApiEnv, deps: DemoDeps, refresh: boolean) {
  const existing = await findTemplate(deps.authDb);
  if (existing && !refresh) {
    throw new DemoError('The template exists; pnpm demo:template --refresh rebuilds it');
  }
  if (existing) {
    console.log('Deleting the old template (existing demos are not affected)…');
    await deleteDemo(deps, existing);
  }
  await deleteUnfinishedTemplate(deps);

  const corpus = await fetchCorpus({
    cacheDir: resolve(repoRoot(), '.cache/corpus'),
    entries: CORPUS,
    onProgress: (done, total) => process.stdout.write(`\r  read ${String(done)}/${String(total)}`),
  });
  process.stdout.write('\n');
  const evalSet = handbookEvalSet();
  const password = randomBytes(18).toString('base64url');
  const slug = TEMPLATE_WORKSPACE.slug;
  const people = {
    admin: { email: personaEmail('owner', slug), name: DEMO_PERSONAS.owner.name },
    hr: { email: personaEmail('hr', slug), name: DEMO_PERSONAS.hr.name },
    engineering: { email: personaEmail('engineering', slug), name: DEMO_PERSONAS.engineering.name },
  };

  const queueConnection = new Redis(env.REDIS_URL);
  const queue = (name: string, options: object) =>
    new Queue(name, {
      connection: queueConnection,
      prefix: env.QUEUE_PREFIX,
      defaultJobOptions: options,
    });
  const ingestion = queue(INGESTION_QUEUE, INGEST_JOB_OPTIONS);
  const documentAcl = queue(DOCUMENT_ACL_QUEUE, REINDEX_ACL_JOB_OPTIONS);
  let personas: DemoPersonaIds;
  let tenantId: string;
  try {
    console.log('Uploading the corpus…');
    const seeded = await seedDemo(
      { ...deps, ingestion, documentAcl },
      corpus.map((file) => ({
        collection: file.entry.collection,
        sharing: file.entry.sharing,
        title: file.title,
        fileName: file.fileName,
        body: file.body,
      })),
      password,
      {
        config: { workspace: TEMPLATE_WORKSPACE, people },
        evalSet,
        onFile: (done, total) =>
          process.stdout.write(`\r  uploaded ${String(done)}/${String(total)}`),
      },
    );
    process.stdout.write('\n');
    tenantId = seeded.tenantId;
    personas = {
      owner: seeded.userIds.admin,
      hr: seeded.userIds.hr,
      engineering: seeded.userIds.engineering,
    };
    await waitForIndexing(deps.db, tenantId);
    if ((await demoStatus(deps.db, tenantId)).failed.length > 0) {
      throw new DemoError('Some documents failed to index; fix them, then run --refresh');
    }
  } finally {
    await Promise.all([ingestion.close(), documentAcl.close()]);
    await queueConnection.quit();
  }

  console.log('Showcase (AI calls unless the providers are fake)…');
  const tracing = startTracing({
    baseUrl: env.LANGFUSE_BASE_URL,
    publicKey: env.LANGFUSE_PUBLIC_KEY,
    secretKey: env.LANGFUSE_SECRET_KEY,
    enabled: env.LANGFUSE_ENABLED,
    environment: env.NODE_ENV,
  });
  const nest = await NestFactory.createApplicationContext(AppModule.register({ env, tracing }), {
    logger: ['error', 'warn'],
  });
  try {
    await runShowcase(nest, {
      env,
      tenantId,
      personas,
      evalSet,
      hrTitles: corpus.filter((file) => file.entry.sharing === 'hr').map((file) => file.title),
      log: (line) => console.log(line),
    });
  } finally {
    await nest.close();
    await tracing?.shutdown();
  }
  await waitForSharing(deps.db, tenantId);
  await registerTemplate(deps.authDb, { tenantId, slug, personas });

  console.log(
    `\nTemplate "${TEMPLATE_WORKSPACE.name}" is ready. Its logins (never give them out):`,
  );
  console.table(Object.values(people).map((person) => ({ email: person.email })));
  console.log(`Password: ${password}`);
}

/** A template build that stopped before it was recorded: delete what it left. */
async function deleteUnfinishedTemplate(deps: DemoDeps) {
  const slug = TEMPLATE_WORKSPACE.slug;
  const [tenant] = await deps.authDb
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, slug));
  const emails = (['owner', 'hr', 'engineering'] as const).map((p) => personaEmail(p, slug));
  const accounts = await deps.authDb
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(inArray(users.email, emails));
  if (!tenant && accounts.length === 0) return;
  console.log('Deleting an unfinished template from an earlier run…');
  const idOf = (persona: 'owner' | 'hr' | 'engineering') =>
    accounts.find((a) => a.email === personaEmail(persona, slug))?.id ?? crypto.randomUUID();
  await deleteDemo(deps, {
    id: crypto.randomUUID(),
    tenantId: tenant?.id ?? crypto.randomUUID(),
    userLabel: 'Demo template',
    slug,
    personaUserIds: { owner: idOf('owner'), hr: idOf('hr'), engineering: idOf('engineering') },
    accessCodeLabel: null,
    isTemplate: true,
    expiresAt: null,
    createdAt: new Date(),
  });
}

/** The showcase's sharing change is copied onto chunks by the worker: wait for it. */
async function waitForSharing(db: Database, tenantId: string) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const pending = await withTenantContext(db, { tenantId }, (tx) =>
      tx
        .select({ id: documents.id })
        .from(documents)
        .where(sql`${documents.aclPending}`),
    );
    if (pending.length === 0) return;
    await new Promise((done) => setTimeout(done, 2000));
  }
  throw new DemoError('The sharing change was not applied in 2 minutes: is the worker running?');
}

function storageFor(env: ApiEnv): ObjectStorage {
  return new ObjectStorage({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
