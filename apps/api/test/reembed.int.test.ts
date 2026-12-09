import { randomUUID } from 'node:crypto';
import { createFakeEmbedder, NO_USAGE_LIMITS, passageInput } from '@evidence/ai';
import { createDb } from '@evidence/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reembedWorkspace, StillIndexingError } from '../src/scripts/reembed/reembed-workspace.js';
import { testEnv } from './support/env.js';
import { addIndexedDocument, addIndexedVersion, vectorOf } from './support/indexed-documents.js';

// pnpm reembed: every chunk of one workspace gets the vector of today's passageInput, in
// place; other workspaces and other models' chunks are left alone.

const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });
const app = createDb(testEnv.TEST_DATABASE_URL, { max: 2 });
const tenantId = randomUUID();
const neighbourId = randomUUID();
const collectionId = randomUUID();
const neighbourCollection = randomUUID();
const run = tenantId.slice(0, 8);

const LEAVE = 'Parental leave lasts sixteen weeks.';
let leaveId: string;
let neighbourChunk: string;

/** Whether the chunk's stored vector is `vector` (compared by pgvector, not as text). */
const hasVector = async (chunkId: string, vector: string) => {
  const { rows } = await owner.db.execute<{ same: boolean }>(sql`
    select embedding = ${vector}::vector as same from chunks where id = ${chunkId}`);
  return rows[0]?.same;
};

const chunkIds = async (documentId: string) => {
  const { rows } = await owner.db.execute<{ id: string }>(
    sql`select id from chunks where document_id = ${documentId}`,
  );
  return rows.map((row) => row.id);
};

beforeAll(async () => {
  await owner.db.execute(sql`
    insert into tenants (id, name, slug) values
      (${tenantId}, 'Reembed', ${`reembed-${run}`}),
      (${neighbourId}, 'Neighbour', ${`reembed-neighbour-${run}`})`);
  await owner.db.execute(sql`
    insert into collections (id, tenant_id, name) values
      (${collectionId}, ${tenantId}, 'Policies'),
      (${neighbourCollection}, ${neighbourId}, 'Policies')`);
  leaveId = await addIndexedDocument(owner.db, {
    tenantId,
    collectionId,
    title: 'Leave policy',
    text: LEAVE,
    vector: await vectorOf(LEAVE),
  });
  // Another version with the same passage: one input, sent once.
  await addIndexedVersion(owner.db, {
    tenantId,
    documentId: leaveId,
    version: 2,
    text: LEAVE,
    vector: await vectorOf(LEAVE),
    principals: ['workspace'],
    current: false,
  });
  const neighbourDoc = await addIndexedDocument(owner.db, {
    tenantId: neighbourId,
    collectionId: neighbourCollection,
    title: 'Neighbour policy',
    text: LEAVE,
    vector: await vectorOf(LEAVE),
  });
  [neighbourChunk] = (await chunkIds(neighbourDoc)) as [string];
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where id in (${tenantId}, ${neighbourId})`);
  await Promise.all([owner.pool.end(), app.pool.end()]);
});

describe('reembedWorkspace', () => {
  it("re-embeds every version's chunks with the title, once per distinct input", async () => {
    const embedder = createFakeEmbedder();
    const other = await addIndexedDocument(owner.db, {
      tenantId,
      collectionId,
      title: 'Old model',
      text: 'Embedded by another model.',
      vector: await vectorOf('Embedded by another model.'),
    });
    await owner.db.execute(
      sql`update chunks set embedding_model = 'older-model' where document_id = ${other}`,
    );

    const outcome = await reembedWorkspace(
      { db: app.db, embedder, limits: NO_USAGE_LIMITS },
      tenantId,
    );

    const input = passageInput({ title: 'Leave policy', headingPath: [], text: LEAVE });
    expect(embedder.calls).toEqual([[input]]);
    expect(outcome).toEqual({ documents: 1, chunks: 2, embedded: 1, otherModel: 1 });
    const expected = await vectorOf(input);
    for (const id of await chunkIds(leaveId)) expect(await hasVector(id, expected)).toBe(true);
    // The other model's chunk and the neighbour workspace keep their vectors.
    const [otherChunk] = (await chunkIds(other)) as [string];
    expect(await hasVector(otherChunk, await vectorOf('Embedded by another model.'))).toBe(true);
    expect(await hasVector(neighbourChunk, await vectorOf(LEAVE))).toBe(true);

    const { rows } = await owner.db.execute<{ n: number }>(sql`
      select count(*)::int as n from usage_events
      where tenant_id = ${tenantId} and operation = 'ingest.embed'
        and metadata ->> 'reembed' = 'true'`);
    expect(rows[0]?.n).toBe(1);
  });

  it('refuses while a version is still being indexed', async () => {
    await addIndexedVersion(owner.db, {
      tenantId,
      documentId: leaveId,
      version: 3,
      text: LEAVE,
      vector: await vectorOf(LEAVE),
      principals: ['workspace'],
      status: 'parsing',
      current: false,
    });
    const embedder = createFakeEmbedder();
    await expect(
      reembedWorkspace({ db: app.db, embedder, limits: NO_USAGE_LIMITS }, tenantId),
    ).rejects.toBeInstanceOf(StillIndexingError);
    expect(embedder.calls).toHaveLength(0);
  });
});
