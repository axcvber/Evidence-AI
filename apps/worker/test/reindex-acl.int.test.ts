import { randomUUID } from 'node:crypto';
import {
  chunks,
  createDb,
  loadUserPrincipals,
  searchableChunks,
  withTenantContext,
} from '@evidence/db';
import { DOCUMENT_ACL_QUEUE, REINDEX_ACL_JOB, REINDEX_ACL_JOB_OPTIONS } from '@evidence/shared';
import { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processReindexAcl } from '../src/acl/reindex-acl.processor.js';
import { sweepAclPending } from '../src/maintenance/sweep-acl-pending.js';
import { testEnv } from './support/env.js';

// Fixed ids, unique to this file (other suites share evidence_test).
const id = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const tenantA = id('ac1a0a');
const tenantB = id('ac1a0b');
const collectionA = id('ac1a0c');
const collectionB = id('ac1a0d');
const hrGroup = id('ac1a0e');
const hrUser = id('ac1a0f');
const otherUser = id('ac1a10');

const app = createDb(testEnv.TEST_DATABASE_URL, { max: 3 });
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });

/** A document shared with the workspace, with `versions` ready versions of one chunk each. */
async function indexedDocument({
  tenantId = tenantA,
  versions = 1,
}: { tenantId?: string; versions?: number } = {}) {
  const documentId = randomUUID();
  const collection = tenantId === tenantA ? collectionA : collectionB;
  await owner.db.execute(sql`
    insert into documents (id, tenant_id, collection_id, title)
    values (${documentId}, ${tenantId}, ${collection}, 'Pay bands')`);
  let current = '';
  for (let n = 1; n <= versions; n++) {
    current = randomUUID();
    await owner.db.execute(sql`
      insert into document_versions (id, tenant_id, document_id, version, s3_key, file_name,
                                     mime_type, size_bytes, content_hash, status)
      values (${current}, ${tenantId}, ${documentId}, ${n}, ${`acl-test/${current}`}, 'a.md',
              'text/markdown', 1, repeat('0', 64), 'ready')`);
    await owner.db.execute(sql`
      insert into chunks (tenant_id, document_id, version_id, chunk_index, text, text_hash,
                          token_count, char_start, char_end, embedding, embedding_model,
                          allowed_principals)
      values (${tenantId}, ${documentId}, ${current}, 0, 'Pay bands', repeat('a', 64), 2, 0, 9,
              array_fill(0.1::real, array[1536])::vector, 'test', array['workspace'])`);
  }
  await owner.db.execute(sql`
    update documents set current_version_id = ${current} where id = ${documentId}`);
  await owner.db.execute(sql`
    insert into document_acl (tenant_id, document_id, principal_type)
    values (${tenantId}, ${documentId}, 'workspace')`);
  return documentId;
}

/** A sharing change as the API saves it: restricted to the HR group, pending since `since`. */
async function restrictToHr(documentId: string, since = sql`now()`) {
  await owner.db.execute(sql`delete from document_acl where document_id = ${documentId}`);
  await owner.db.execute(sql`
    insert into document_acl (tenant_id, document_id, principal_type, group_id)
    values (${tenantA}, ${documentId}, 'group', ${hrGroup})`);
  await owner.db.execute(sql`
    update documents set acl_pending = true, acl_pending_since = ${since}
    where id = ${documentId}`);
}

async function principalsOf(documentId: string) {
  const { rows } = await owner.db.execute<{ allowed_principals: string[] }>(
    sql`select allowed_principals from chunks where document_id = ${documentId}`,
  );
  return rows.map((row) => row.allowed_principals);
}

async function pending(documentId: string) {
  const { rows } = await owner.db.execute<{ acl_pending: boolean; since: boolean }>(sql`
    select acl_pending, acl_pending_since is not null as since
    from documents where id = ${documentId}`);
  return rows[0];
}

/** Chunks of the document that `userId` would retrieve in a search. */
async function searchableBy(userId: string, documentId: string) {
  return withTenantContext(app.db, { tenantId: tenantA, userId }, async (tx) => {
    const principals = await loadUserPrincipals(tx, userId);
    const rows = await tx
      .select({ id: chunks.id })
      .from(chunks)
      .where(sql`${chunks.documentId} = ${documentId} and ${searchableChunks(principals)}`);
    return rows.length;
  });
}

const job = (documentId: string, tenantId = tenantA) => ({ tenantId, documentId });

beforeAll(async () => {
  await owner.db.execute(sql`delete from tenants where id in ${[tenantA, tenantB]}`);
  await owner.db.execute(sql`delete from users where id in ${[hrUser, otherUser]}`);
  await owner.db.execute(sql`
    insert into tenants (id, name, slug) values
      (${tenantA}, 'ACL A', 'acl-test-a'), (${tenantB}, 'ACL B', 'acl-test-b')`);
  await owner.db.execute(sql`
    insert into collections (id, tenant_id, name) values
      (${collectionA}, ${tenantA}, 'C'), (${collectionB}, ${tenantB}, 'C')`);
  await owner.db.execute(sql`
    insert into users (id, name, email) values
      (${hrUser}, 'HR', 'acl-test-hr@example.test'),
      (${otherUser}, 'Other', 'acl-test-other@example.test')`);
  await owner.db.execute(sql`
    insert into memberships (tenant_id, user_id, role) values
      (${tenantA}, ${hrUser}, 'owner'), (${tenantA}, ${otherUser}, 'viewer')`);
  await owner.db.execute(
    sql`insert into groups (id, tenant_id, name) values (${hrGroup}, ${tenantA}, 'HR')`,
  );
  await owner.db.execute(sql`
    insert into group_members (tenant_id, group_id, user_id)
    values (${tenantA}, ${hrGroup}, ${hrUser})`);
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where id in ${[tenantA, tenantB]}`);
  await owner.db.execute(sql`delete from users where id in ${[hrUser, otherUser]}`);
  await app.pool.end();
  await owner.pool.end();
});

describe('copying a sharing change onto the chunks', () => {
  it('updates the chunks of every version and makes the document searchable again', async () => {
    const documentId = await indexedDocument({ versions: 2 });
    await restrictToHr(documentId);
    // Hidden from everyone while pending, even from those who will keep access.
    expect(await searchableBy(hrUser, documentId)).toBe(0);
    expect(await searchableBy(otherUser, documentId)).toBe(0);

    expect(await processReindexAcl(app.db, job(documentId))).toEqual({
      status: 'reindexed',
      chunks: 2,
    });

    expect(await principalsOf(documentId)).toEqual([[`group:${hrGroup}`], [`group:${hrGroup}`]]);
    expect(await pending(documentId)).toEqual({ acl_pending: false, since: false });
    expect(await searchableBy(hrUser, documentId)).toBe(1);
    expect(await searchableBy(otherUser, documentId)).toBe(0);
  });

  it('does nothing when the sharing is already applied, or the document is gone', async () => {
    const documentId = await indexedDocument();
    expect(await processReindexAcl(app.db, job(documentId))).toEqual({
      status: 'skipped',
      reason: 'sharing already applied',
    });
    expect(await processReindexAcl(app.db, job(randomUUID()))).toMatchObject({
      status: 'skipped',
      reason: 'document not found',
    });
  });

  it("can't touch another workspace's document", async () => {
    const theirs = await indexedDocument({ tenantId: tenantB });
    await owner.db.execute(sql`
      update documents set acl_pending = true, acl_pending_since = now() where id = ${theirs}`);

    // A job naming tenant A with tenant B's document finds nothing (RLS).
    expect(await processReindexAcl(app.db, job(theirs, tenantA))).toMatchObject({
      status: 'skipped',
      reason: 'document not found',
    });
    expect(await pending(theirs)).toEqual({ acl_pending: true, since: true });
  });

  it('refuses a payload without a valid tenant', async () => {
    await expect(processReindexAcl(app.db, { documentId: randomUUID() })).rejects.toThrow();
  });

  it('leaves a document shared with nobody hidden rather than unreachable', async () => {
    const documentId = await indexedDocument();
    await owner.db.execute(sql`delete from document_acl where document_id = ${documentId}`);
    await owner.db.execute(sql`
      update documents set acl_pending = true, acl_pending_since = now() where id = ${documentId}`);

    await expect(processReindexAcl(app.db, job(documentId))).rejects.toThrow(/nobody/);
    expect(await pending(documentId)).toEqual({ acl_pending: true, since: true });
    expect(await principalsOf(documentId)).toEqual([['workspace']]);
  });

  it('waits for a sharing change still being saved, then copies it', async () => {
    const documentId = await indexedDocument();
    await restrictToHr(documentId);
    // A second change in progress: its transaction holds the document row.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const change = withTenantContext(app.db, { tenantId: tenantA }, async (tx) => {
      await tx.execute(sql`select id from documents where id = ${documentId} for update`);
      await tx.execute(sql`delete from document_acl where document_id = ${documentId}`);
      await tx.execute(sql`
        insert into document_acl (tenant_id, document_id, principal_type, user_id)
        values (${tenantA}, ${documentId}, 'user', ${otherUser})`);
      locked();
      await held;
    });
    await isLocked;

    const reindex = processReindexAcl(app.db, job(documentId));
    await waitForLockWait();
    release();
    await change;
    await reindex;

    // The job read the sharing only once the change had committed.
    expect(await principalsOf(documentId)).toEqual([[`user:${otherUser}`]]);
  });
});

/** Until some transaction is waiting for a lock (the job, blocked on the document row). */
async function waitForLockWait() {
  for (let i = 0; i < 100; i++) {
    const { rows } = await owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from pg_locks where not granted`,
    );
    if ((rows[0]?.n ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Nothing waited for the lock');
}

describe('the sharing sweep', () => {
  it('re-queues documents whose sharing change waited too long, and only those', async () => {
    const prefix = `evidence:test:${randomUUID()}:queue`;
    const connection = new Redis(testEnv.TEST_REDIS_URL);
    const queue = new Queue(DOCUMENT_ACL_QUEUE, { connection, prefix });
    try {
      const stale = await indexedDocument();
      await restrictToHr(stale, sql`now() - interval '1 hour'`);
      const recent = await indexedDocument();
      await restrictToHr(recent);
      const theirs = await indexedDocument({ tenantId: tenantB });
      await owner.db.execute(sql`
        update documents set acl_pending = true, acl_pending_since = now() - interval '1 hour'
        where id = ${theirs}`);

      // Other tests' pending documents may be swept too; only these are checked.
      await sweepAclPending(app.db, queue, { olderThanMinutes: 2, maxDocuments: 1000 });
      const jobs = await queue.getJobs(['waiting']);
      const queued = jobs.map((j) => (j.data as { documentId: string }).documentId);
      expect(queued).toContain(stale);
      expect(queued).not.toContain(recent);
      // Every workspace is swept; each job carries its document's own tenant.
      const theirJob = jobs.find((j) => (j.data as { documentId: string }).documentId === theirs);
      expect(theirJob?.data).toEqual({ tenantId: tenantB, documentId: theirs });
      expect(theirJob?.name).toBe(REINDEX_ACL_JOB);
      expect(theirJob?.opts.attempts).toBe(REINDEX_ACL_JOB_OPTIONS.attempts);
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
      await connection.quit();
    }
  });
});
