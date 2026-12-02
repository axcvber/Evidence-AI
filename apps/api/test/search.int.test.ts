import { randomUUID } from 'node:crypto';
import { createFakeEmbedder, createFakeReranker } from '@evidence/ai';
import { createDb } from '@evidence/db';
import type { SearchCandidate } from '@evidence/shared';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TestApp } from './support/app.js';
import {
  Agent,
  createWorkspace,
  expectSignedIn,
  inviteAndJoin,
  JoinedMember,
  signUpVerified,
  uniqueEmail,
  uniqueSlug,
} from './support/auth.js';
import { testEnv } from './support/env.js';

let t: TestApp;
let tenantId: string;
let ownerAgent: Agent;
let viewer: JoinedMember;
let collectionId: string;
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });
// The same fake embedder the test app uses: same text, same vector.
const embedder = createFakeEmbedder();
// The app's reranker, so tests can see its calls and make it fail.
const reranker = createFakeReranker();
const QUERY = 'parental leave';

async function vectorOf(text: string): Promise<string> {
  const [vector] = (await embedder.embed([text])).embeddings;
  return `[${(vector ?? []).join(',')}]`;
}

/** A ready, current document with one chunk, shared as given. */
async function addDocument(title: string, text: string, vector: string, groupId?: string) {
  const documentId = randomUUID();
  const versionId = randomUUID();
  await owner.db.execute(sql`
    insert into documents (id, tenant_id, collection_id, title)
    values (${documentId}, ${tenantId}, ${collectionId}, ${title})`);
  await owner.db.execute(sql`
    insert into document_versions (id, tenant_id, document_id, version, s3_key, file_name,
                                   mime_type, size_bytes, content_hash, status)
    values (${versionId}, ${tenantId}, ${documentId}, 1, ${`test/${versionId}`}, 'doc.md',
            'text/markdown', 10, repeat('a', 64), 'ready')`);
  await owner.db.execute(sql`
    insert into chunks (tenant_id, document_id, version_id, chunk_index, text, text_hash,
                        token_count, char_start, char_end, embedding, embedding_model,
                        allowed_principals)
    values (${tenantId}, ${documentId}, ${versionId}, 0, ${text}, repeat('b', 64), 5, 0,
            ${text.length}, ${vector}::vector, 'fake-embedding',
            ${`{${groupId ? `group:${groupId}` : 'workspace'}}`}::text[])`);
  await owner.db.execute(
    sql`update documents set current_version_id = ${versionId} where id = ${documentId}`,
  );
}

const search = (agent: Agent, body: object) => agent.post('/api/search').send(body);

beforeAll(async () => {
  t = await createTestApp({ reranker });
  ownerAgent = await signUpVerified(t.server, t.emails, uniqueEmail('search-owner'));
  tenantId = await createWorkspace(ownerAgent, 'Search', uniqueSlug('search'));
  await expectSignedIn(ownerAgent);
  viewer = await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer');
  collectionId = (
    (await ownerAgent.post('/api/collections').send({ name: 'Policies' }).expect(201)).body as {
      id: string;
    }
  ).id;
  const hrGroupId = (
    (await ownerAgent.post('/api/groups').send({ name: 'HR' }).expect(201)).body as { id: string }
  ).id;

  await addDocument('Leave policy', 'Parental leave lasts sixteen weeks.', await vectorOf(QUERY));
  await addDocument('Expenses', 'Expenses are paid monthly.', await vectorOf('expenses'));
  // Shared only with HR, which the viewer isn't in: the best match, and never returned.
  await addDocument(
    'Salary bands',
    'Parental leave pay and salary bands.',
    await vectorOf(QUERY),
    hrGroupId,
  );
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where id = ${tenantId}`);
  await owner.pool.end();
  await t.app.close();
});

describe('POST /search', () => {
  it('returns the passages the caller can read, ranked by both lists', async () => {
    const res = await search(viewer.agent, { query: QUERY }).expect(200);
    const results = (res.body as { results: SearchCandidate[] }).results;

    expect(results[0]).toMatchObject({
      documentTitle: 'Leave policy',
      text: 'Parental leave lasts sixteen weeks.',
      semanticRank: 1,
      keywordRank: 1,
    });
    expect(results.map((r) => r.documentTitle)).not.toContain('Salary bands');
  });

  it('records each query as a metered embedding call', async () => {
    const before = await owner.db.execute<{ n: number }>(sql`
      select count(*)::int as n from usage_events
      where tenant_id = ${tenantId} and operation = 'search.embed'`);
    await search(viewer.agent, { query: 'expenses' }).expect(200);
    const { rows } = await owner.db.execute<{ n: number; user_id: string }>(sql`
      select count(*)::int as n, max(user_id::text) as user_id from usage_events
      where tenant_id = ${tenantId} and operation = 'search.embed'`);
    expect(rows[0]?.n).toBe((before.rows[0]?.n ?? 0) + 1);
    expect(rows[0]?.user_id).toBe(viewer.userId);
  });

  it('respects the limit and validates the question', async () => {
    const res = await search(viewer.agent, { query: QUERY, limit: 1 }).expect(200);
    expect((res.body as { results: unknown[] }).results).toHaveLength(1);

    const empty = await search(viewer.agent, { query: '   ' }).expect(400);
    expect(empty.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    await search(viewer.agent, { query: QUERY, limit: 51 }).expect(400);
  });

  it('refuses at the monthly cost limit, without searching', async () => {
    await owner.db.execute(
      sql`update tenants set monthly_cost_limit_usd = 0 where id = ${tenantId}`,
    );
    try {
      const res = await search(viewer.agent, { query: QUERY }).expect(402);
      expect(res.body).toMatchObject({ code: 'COST_LIMIT_EXCEEDED' });
    } finally {
      await owner.db.execute(
        sql`update tenants set monthly_cost_limit_usd = 50 where id = ${tenantId}`,
      );
    }
  });

  it('returns a plain-text snippet with the matched terms marked', async () => {
    const res = await search(viewer.agent, { query: QUERY }).expect(200);
    const [top] = (res.body as { results: SearchCandidate[] }).results;
    expect(top).toMatchObject({
      fileName: 'doc.md',
      snippet: 'Parental leave lasts sixteen weeks',
    });
    expect(top?.highlights.map(([a, b]) => top.snippet.slice(a, b))).toEqual(['Parental', 'leave']);
    expect(Date.parse(top?.updatedAt ?? '')).not.toBeNaN();
  });

  it('applies the filters', async () => {
    const titles = async (filters: object) =>
      (
        (await search(viewer.agent, { query: QUERY, ...filters }).expect(200)).body as {
          results: SearchCandidate[];
        }
      ).results.map((r) => r.documentTitle);

    expect(await titles({ collectionIds: [collectionId] })).toContain('Leave policy');
    expect(await titles({ fileTypes: ['pdf'] })).toEqual([]);
    expect(await titles({ fileTypes: ['md'] })).toContain('Leave policy');
    expect(await titles({ updatedAfter: new Date(Date.now() + 3600_000).toISOString() })).toEqual(
      [],
    );
    // Another workspace's (or a made-up) collection simply matches nothing.
    expect(await titles({ collectionIds: [randomUUID()] })).toEqual([]);
  });

  it('refuses invalid filters', async () => {
    for (const filters of [
      { collectionIds: ['not-a-uuid'] },
      { fileTypes: ['exe'] },
      { updatedAfter: 'yesterday' },
    ]) {
      const res = await search(viewer.agent, { query: QUERY, ...filters }).expect(400);
      expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
  });

  it('reranks the candidates and records the call', async () => {
    reranker.calls.length = 0;
    const res = await search(viewer.agent, { query: 'paid monthly', limit: 2 }).expect(200);
    const body = res.body as { results: SearchCandidate[]; reranked: boolean };

    expect(body.reranked).toBe(true);
    // The fake reranker scores by shared words: "Expenses are paid monthly." wins.
    expect(body.results[0]).toMatchObject({ documentTitle: 'Expenses', rerankRank: 1 });
    expect(body.results.map((r) => r.rerankRank)).toEqual([1, 2]);
    const scores = body.results.map((r) => r.rerankScore ?? -1);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    // It chose from up to 50 retrieved candidates (here every readable one) and kept 2.
    expect(reranker.calls).toHaveLength(1);
    expect(reranker.calls[0]?.topN).toBe(2);
    expect(reranker.calls[0]?.documents.some((d) => d.includes('Salary bands'))).toBe(false);

    const { rows } = await owner.db.execute<{ metadata: Record<string, unknown> }>(sql`
      select metadata from usage_events
      where tenant_id = ${tenantId} and operation = 'search.rerank'
        and user_id = ${viewer.userId}
      order by created_at desc limit 1`);
    expect(rows[0]?.metadata).toMatchObject({ searchUnits: 1 });
    expect(rows[0]?.metadata.documents).toBeGreaterThan(0);
  });

  it('keeps the hybrid order when reranking is turned off', async () => {
    reranker.calls.length = 0;
    const res = await search(viewer.agent, { query: QUERY, rerank: false }).expect(200);
    const body = res.body as { results: SearchCandidate[]; reranked: boolean };
    expect(body.reranked).toBe(false);
    expect(body.results[0]).toMatchObject({ rerankScore: null, rerankRank: null });
    expect(reranker.calls).toHaveLength(0);
  });

  it('falls back to the hybrid order when the reranker fails', async () => {
    reranker.fail = new Error('429 rate limited');
    try {
      const res = await search(viewer.agent, { query: QUERY }).expect(200);
      const body = res.body as { results: SearchCandidate[]; reranked: boolean };
      expect(body.reranked).toBe(false);
      expect(body.results[0]).toMatchObject({ documentTitle: 'Leave policy', rerankRank: null });
    } finally {
      reranker.fail = null;
    }
  });

  it('needs a session and an active workspace', async () => {
    await request(t.server).post('/api/search').send({ query: QUERY }).expect(401);
    const loner = await signUpVerified(t.server, t.emails, uniqueEmail('search-loner'));
    const res = await search(loner, { query: QUERY }).expect(403);
    expect(res.body).toMatchObject({ code: 'NO_ACTIVE_WORKSPACE' });
  });
});

describe('POST /search without an embedding provider', () => {
  it('answers 503', async () => {
    const bare = await createTestApp({ embedder: null });
    try {
      const agent = await signUpVerified(bare.server, bare.emails, uniqueEmail('search-bare'));
      const bareTenant = await createWorkspace(agent, 'Bare', uniqueSlug('bare'));
      await expectSignedIn(agent);
      const res = await search(agent, { query: QUERY }).expect(503);
      expect(res.body).toMatchObject({ code: 'SEARCH_NOT_CONFIGURED' });
      await owner.db.execute(sql`delete from tenants where id = ${bareTenant}`);
    } finally {
      await bare.app.close();
    }
  });
});

describe('POST /search without a reranker', () => {
  it('returns the hybrid order', async () => {
    const plain = await createTestApp({ reranker: null });
    try {
      const agent = await signUpVerified(plain.server, plain.emails, uniqueEmail('search-plain'));
      const plainTenant = await createWorkspace(agent, 'Plain', uniqueSlug('plain'));
      await expectSignedIn(agent);
      const res = await search(agent, { query: QUERY }).expect(200);
      expect(res.body).toEqual({ results: [], reranked: false });
      await owner.db.execute(sql`delete from tenants where id = ${plainTenant}`);
    } finally {
      await plain.app.close();
    }
  });
});
