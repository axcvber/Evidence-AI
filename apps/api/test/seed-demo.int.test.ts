import { randomUUID } from 'node:crypto';
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import {
  createDb,
  Database,
  documents,
  loadUserPrincipals,
  readableDocuments,
  withTenantContext,
} from '@evidence/db';
import { handbookEvalSet } from '@evidence/evals';
import { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUTH } from '../src/auth/auth.constants.js';
import type { Auth } from '../src/auth/better-auth/auth.js';
import { DATABASE } from '../src/database/database.module.js';
import { DOCUMENT_ACL, INGESTION } from '../src/queue/queue.module.js';
import {
  DemoConfig,
  DemoFile,
  DemoSeedDeps,
  demoStatus,
  seedDemo,
} from '../src/scripts/demo/demo-seed.js';
import { demoPassword } from '../src/scripts/seed-demo.js';
import { ObjectStorage } from '../src/storage/object-storage.js';
import { createTestApp, TestApp } from './support/app.js';
import { testEnv } from './support/env.js';

let t: TestApp;
let deps: DemoSeedDeps;
let tenantId: string;
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });
const authConnection = createDb(testEnv.TEST_AUTH_DATABASE_URL, { max: 1 });
const PASSWORD = 'demo-test-password';

// Unique per run, so this never touches a real demo workspace or another run's.
const run = randomUUID().slice(0, 8);
const config: DemoConfig = {
  workspace: { slug: `demo-test-${run}`, name: 'Demo (test)' },
  people: {
    admin: { email: `admin-${run}@demo.test`, name: 'Ada Admin' },
    hr: { email: `hr-${run}@demo.test`, name: 'Holly HR' },
    engineering: { email: `engineering-${run}@demo.test`, name: 'Eli Engineer' },
  },
};

const leave: DemoFile = {
  collection: 'People',
  sharing: 'workspace',
  title: 'Time off',
  fileName: 'time-off.md',
  body: `# Time off ${run}\n\nEveryone gets 25 days of leave.\n`,
};
const salaries: DemoFile = {
  collection: 'People',
  sharing: 'hr',
  title: 'Salary bands',
  fileName: 'salary-bands.md',
  body: `# Salary bands ${run}\n\nConfidential.\n`,
};
const paging: DemoFile = {
  collection: 'Engineering',
  sharing: 'engineering',
  title: 'Paging runbook',
  fileName: 'paging.md',
  body: `# Paging ${run}\n\nAcknowledge within 5 minutes.\n`,
};
const corpus = [leave, salaries, paging];

// The real handbook eval set: it must import into a workspace with the demo groups.
const evalSet = handbookEvalSet();
const seed = (files: DemoFile[] = corpus) => seedDemo(deps, files, PASSWORD, { config, evalSet });

async function count(query: ReturnType<typeof sql>): Promise<number> {
  const { rows } = await owner.db.execute<{ n: number }>(query);
  return rows[0]?.n ?? 0;
}

/** Titles the user can read, through the same filter every document endpoint uses. */
function readableTitles(db: Database, userId: string): Promise<string[]> {
  return withTenantContext(db, { tenantId, userId }, async (tx) => {
    const principals = await loadUserPrincipals(tx, userId);
    const rows = await tx
      .select({ title: documents.title })
      .from(documents)
      .where(readableDocuments(principals));
    return rows.map((row) => row.title).sort();
  });
}

beforeAll(async () => {
  t = await createTestApp();
  deps = {
    auth: t.app.get<Auth>(AUTH),
    authDb: authConnection.db,
    db: t.app.get<Database>(DATABASE),
    storage: t.app.get(ObjectStorage),
    ingestion: t.app.get<Queue>(INGESTION),
    documentAcl: t.app.get<Queue>(DOCUMENT_ACL),
  };
});

afterAll(async () => {
  if (tenantId) {
    const s3 = new S3Client({
      endpoint: testEnv.S3_ENDPOINT,
      region: testEnv.S3_REGION,
      forcePathStyle: true,
      credentials: {
        accessKeyId: testEnv.S3_ACCESS_KEY_ID,
        secretAccessKey: testEnv.S3_SECRET_ACCESS_KEY,
      },
    });
    const listed = await s3.send(
      new ListObjectsV2Command({ Bucket: testEnv.S3_BUCKET, Prefix: `tenants/${tenantId}/` }),
    );
    const keys = (listed.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
    if (keys.length > 0) {
      await s3.send(
        new DeleteObjectsCommand({ Bucket: testEnv.S3_BUCKET, Delete: { Objects: keys } }),
      );
    }
    s3.destroy();
    await owner.db.execute(sql`delete from tenants where id = ${tenantId}`);
  }
  await owner.db.execute(sql`delete from users where email like ${`%-${run}@demo.test`}`);
  await t.app.get<Queue>(INGESTION).obliterate({ force: true });
  await t.app.close();
  await owner.pool.end();
  await authConnection.pool.end();
});

describe('the demo seed', () => {
  it('creates the people, groups and documents, shared as the manifest says', async () => {
    const result = await seed();
    tenantId = result.tenantId;

    expect(result.counts).toMatchObject({ added: 3, unchanged: 0, skipped: 0 });
    expect(result.evalSet).toEqual({ imported: true });
    expect(
      await count(sql`select count(*)::int as n from eval_cases where tenant_id = ${tenantId}`),
    ).toBe(evalSet.cases.length);
    const { rows: members } = await owner.db.execute<{ email: string; role: string }>(sql`
      select u.email, m.role from memberships m join users u on u.id = m.user_id
      where m.tenant_id = ${tenantId} order by u.email`);
    expect(members).toEqual([
      { email: config.people.admin.email, role: 'owner' },
      { email: config.people.engineering.email, role: 'editor' },
      { email: config.people.hr.email, role: 'editor' },
    ]);
    const { rows: acl } = await owner.db.execute<{ title: string; shared: string }>(sql`
      select d.title, coalesce(g.name, a.principal_type::text) as shared
      from document_acl a join documents d on d.id = a.document_id
      left join groups g on g.id = a.group_id
      where a.tenant_id = ${tenantId} order by d.title`);
    expect(acl).toEqual([
      { title: 'Paging runbook', shared: 'Engineering' },
      { title: 'Salary bands', shared: 'HR' },
      { title: 'Time off', shared: 'workspace' },
    ]);
    // Queued for the worker, one job per version.
    const { rows: versions } = await owner.db.execute<{ id: string }>(
      sql`select id from document_versions where tenant_id = ${tenantId}`,
    );
    for (const version of versions) {
      expect(await deps.ingestion.getJob(version.id)).toBeDefined();
    }
    expect((await demoStatus(deps.db, tenantId)).counts).toEqual({ queued: 3 });
  });

  it('changes nothing when run again', async () => {
    const before = await count(
      sql`select count(*)::int as n from document_versions where tenant_id = ${tenantId}`,
    );
    const jobs = await deps.ingestion.getJobCounts();

    const result = await seed();

    expect(result.counts).toMatchObject({ added: 0, unchanged: 3, 'new-version': 0 });
    expect(result.evalSet).toEqual({ imported: false, casesAdded: 0 });
    expect(
      await count(sql`select count(*)::int as n from eval_sets where tenant_id = ${tenantId}`),
    ).toBe(1);
    expect(
      await count(
        sql`select count(*)::int as n from document_versions where tenant_id = ${tenantId}`,
      ),
    ).toBe(before);
    expect(await deps.ingestion.getJobCounts()).toEqual(jobs);
    expect(
      await count(sql`select count(*)::int as n from groups where tenant_id = ${tenantId}`),
    ).toBe(2);
  });

  it("appends the file's new cases to the existing set, once, without touching the rest", async () => {
    const extra = {
      ...evalSet.cases[0],
      question: 'A question only the newer dataset has?',
    } as (typeof evalSet.cases)[number];
    const grown = { ...evalSet, cases: [...evalSet.cases, extra] };
    const again = () => seedDemo(deps, corpus, PASSWORD, { config, evalSet: grown });

    expect((await again()).evalSet).toEqual({ imported: false, casesAdded: 1 });
    expect((await again()).evalSet).toEqual({ imported: false, casesAdded: 0 });
    const { rows } = await owner.db.execute<{ question: string; position: number }>(sql`
      select question, position from eval_cases where tenant_id = ${tenantId}
      order by position desc limit 1`);
    expect(rows[0]).toEqual({ question: extra.question, position: evalSet.cases.length });
  });

  it('lets sharing, not role, decide who reads what', async () => {
    const { userIds } = await seed();
    expect(await readableTitles(deps.db, userIds.admin)).toEqual(['Time off']);
    expect(await readableTitles(deps.db, userIds.hr)).toEqual(['Salary bands', 'Time off']);
    expect(await readableTitles(deps.db, userIds.engineering)).toEqual([
      'Paging runbook',
      'Time off',
    ]);
  });

  it('skips a changed file while its version is still indexing', async () => {
    const changed = { ...leave, body: `${leave.body}\nUpdated.\n` };
    const result = await seed([changed]);
    expect(result.counts).toMatchObject({ skipped: 1, 'new-version': 0 });
    expect(result.skipped[0]?.title).toBe('Time off');
  });

  it('adds a new version of a changed file once the current one is indexed', async () => {
    await owner.db.execute(
      sql`update document_versions set status = 'ready' where tenant_id = ${tenantId}`,
    );
    const changed = { ...leave, body: `${leave.body}\nUpdated.\n` };

    const result = await seed([changed, salaries, paging]);

    expect(result.counts).toMatchObject({ 'new-version': 1, unchanged: 2 });
    const { rows } = await owner.db.execute<{ version: number; status: string }>(sql`
      select v.version, v.status from document_versions v join documents d on d.id = v.document_id
      where d.tenant_id = ${tenantId} and d.title = 'Time off' order by v.version`);
    expect(rows).toEqual([
      { version: 1, status: 'ready' },
      { version: 2, status: 'queued' },
    ]);
  });

  it('queues a failed document again instead of uploading it twice', async () => {
    await owner.db.execute(sql`
      update document_versions set status = 'failed', error = 'Boom'
      where tenant_id = ${tenantId} and document_id =
        (select id from documents where tenant_id = ${tenantId} and title = 'Salary bands')`);

    const result = await seed([salaries]);

    expect(result.counts).toMatchObject({ retried: 1, added: 0 });
    expect((await demoStatus(deps.db, tenantId)).failed).toEqual([]);
  });
});

describe('the demo password', () => {
  it('is required in production, and has a local default', () => {
    expect(() => demoPassword({ NODE_ENV: 'production', DEMO_SEED_PASSWORD: undefined })).toThrow(
      /DEMO_SEED_PASSWORD/,
    );
    expect(demoPassword({ NODE_ENV: 'production', DEMO_SEED_PASSWORD: 'a-long-password' })).toBe(
      'a-long-password',
    );
    expect(demoPassword({ NODE_ENV: 'development', DEMO_SEED_PASSWORD: undefined })).toBe(
      'evidence-demo-password',
    );
  });
});
