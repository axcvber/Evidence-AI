import { createOfflineChatProviders, type EmbeddingCache } from '@evidence/ai';
import { createDb } from '@evidence/db';
import { sql } from 'drizzle-orm';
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
import { testApiEnv, testEnv } from './support/env.js';
import { addIndexedDocument, vectorOf } from './support/indexed-documents.js';

// Tiny limits so a test reaches them in a few requests. The real ones come from the env
// (CHAT_RATE_LIMIT_*, SEARCH_RATE_LIMIT_*).
const limits = {
  search: {
    user: [{ max: 3, windowSeconds: 60 }],
    workspace: [{ max: 5, windowSeconds: 60 }],
  },
  chat: {
    user: [{ max: 2, windowSeconds: 60 }],
    workspace: [{ max: 100, windowSeconds: 60 }],
  },
};

const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });
const tenants: string[] = [];

async function workspaceWithDocument(t: TestApp, label: string) {
  const agent = await signUpVerified(t.server, t.emails, uniqueEmail(label));
  const tenantId = await createWorkspace(agent, label, uniqueSlug(label));
  tenants.push(tenantId);
  await expectSignedIn(agent);
  const collectionId = (
    (await agent.post('/api/collections').send({ name: 'Policies' }).expect(201)).body as {
      id: string;
    }
  ).id;
  const text = 'Parental leave lasts sixteen weeks for all staff.';
  await addIndexedDocument(owner.db, {
    tenantId,
    collectionId,
    title: 'Leave policy',
    text,
    vector: await vectorOf(text),
  });
  return { agent, tenantId };
}

interface RateLimitedBody {
  code: string;
  message: string;
  details: { scope: string; retryAfterSeconds: number };
}

const search = (agent: Agent, query = 'How long is parental leave?') =>
  agent.post('/api/search').send({ query });

/** search.embed rows recorded for a workspace: one per question actually embedded. */
async function embedCalls(tenantId: string): Promise<number> {
  const { rows } = await owner.db.execute<{ n: number }>(sql`
    select count(*)::int as n from usage_events
    where tenant_id = ${tenantId} and operation = 'search.embed'`);
  return rows[0]?.n ?? 0;
}

afterAll(async () => {
  for (const id of tenants) await owner.db.execute(sql`delete from tenants where id = ${id}`);
  await owner.pool.end();
});

describe('rate limits', () => {
  let t: TestApp;
  let agent: Agent;
  let member: JoinedMember;

  beforeAll(async () => {
    t = await createTestApp({
      chatProviders: createOfflineChatProviders().providers,
      env: testApiEnv({ ANSWER_MIN_RELEVANCE: '0.1' }),
      rateLimits: { enabled: true, limits },
    });
    ({ agent } = await workspaceWithDocument(t, 'limits'));
    member = await inviteAndJoin(t.server, t.emails, agent, 'viewer');
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("refuses a member's request over their limit, with Retry-After, without counting it", async () => {
    for (let i = 0; i < 3; i++) await search(member.agent).expect(200);
    const refused = await search(member.agent).expect(429);
    const body = refused.body as RateLimitedBody;
    expect(body.code).toBe('RATE_LIMITED');
    expect(body.message).toMatch(/^You're searching too quickly\. Try again in \d+ seconds\.$/);
    expect(body.details.scope).toBe('user');
    const retryAfter = Number(refused.headers['retry-after']);
    expect(body.details.retryAfterSeconds).toBe(retryAfter);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    // Refused requests use no quota: the workspace has counted 3 of its 5, so the owner can
    // still search twice.
    await search(member.agent).expect(429);
    await search(agent).expect(200);
    await search(agent).expect(200);
  });

  it('shares the workspace limit across members', async () => {
    // The workspace's 5 are now used (3 by the member, 2 by the owner).
    const refused = await search(agent).expect(429);
    const body = refused.body as RateLimitedBody;
    expect(body.code).toBe('RATE_LIMITED');
    expect(body.message).toMatch(/^This workspace is making too many requests right now/);
    expect(body.details.scope).toBe('workspace');
  });

  it('limits chat on its own quota, and before any work starts', async () => {
    const ask = () =>
      member.agent
        .post('/api/chat')
        .send({ message: 'How long is parental leave?' })
        .buffer(true)
        .parse((res, done) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => (text += chunk));
          res.on('end', () => done(null, text));
        });
    await ask().expect(200);
    await ask().expect(200);
    const refused = await ask().expect(429);
    const body = JSON.parse(String(refused.body)) as RateLimitedBody;
    expect(body.code).toBe('RATE_LIMITED');
    expect(body.message).toMatch(/^You're asking questions too quickly/);
  });

  it('gives a member who belongs to two workspaces a separate quota in each', async () => {
    const other = await workspaceWithDocument(t, 'limits-other');
    // The member, already over the limit in the first workspace, joins a second one.
    await other.agent
      .post('/api/auth/organization/invite-member')
      .send({ email: member.email, role: 'viewer' })
      .expect(200);
    const invitationId = t.emails.lastLinkTo(member.email).split('/').at(-1);
    await member.agent
      .post('/api/auth/organization/accept-invitation')
      .send({ invitationId })
      .expect(200);
    await member.agent
      .post('/api/auth/organization/set-active')
      .send({ organizationId: other.tenantId })
      .expect(200);
    await search(member.agent).expect(200);
  });
});

describe('rate limits when Redis fails', () => {
  it('refuses rather than letting requests through unlimited (fail closed)', async () => {
    const t = await createTestApp({ rateLimits: { enabled: true, limits } });
    try {
      const { agent } = await workspaceWithDocument(t, 'limits-down');
      const redis = t.app.get<{ eval: unknown }>(
        (await import('../src/redis/redis.module.js')).REDIS,
      );
      const original = redis.eval;
      redis.eval = () => Promise.reject(new Error('connection lost'));
      try {
        const res = await search(agent).expect(503);
        expect(res.body).toMatchObject({ code: 'RATE_LIMIT_UNAVAILABLE' });
      } finally {
        redis.eval = original;
      }
    } finally {
      await t.app.close();
    }
  });
});

describe('query embedding cache', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.app.close();
  });

  it('embeds a repeated question once per workspace, whatever its spacing', async () => {
    const { agent, tenantId } = await workspaceWithDocument(t, 'cache');
    const first = await search(agent).expect(200);
    expect(await embedCalls(tenantId), 'after the first search').toBe(1);
    const same = await search(agent).expect(200);
    expect(await embedCalls(tenantId), 'after the same search').toBe(1);
    expect(same.body).toBeTruthy();
    const again = await search(agent, '  How long is   parental leave? ').expect(200);
    expect(await embedCalls(tenantId)).toBe(1);
    // Same vector, so the same results.
    expect((again.body as { results: unknown[] }).results).toEqual(
      (first.body as { results: unknown[] }).results,
    );
    await search(agent, 'Is parental leave paid?').expect(200);
    expect(await embedCalls(tenantId)).toBe(2);
  });

  it("never serves one workspace's vectors to another", async () => {
    const a = await workspaceWithDocument(t, 'cache-a');
    const b = await workspaceWithDocument(t, 'cache-b');
    await search(a.agent, 'Who approves expenses?').expect(200);
    await search(b.agent, 'Who approves expenses?').expect(200);
    expect(await embedCalls(a.tenantId)).toBe(1);
    expect(await embedCalls(b.tenantId)).toBe(1);
  });

  it('still answers when the cache fails, embedding each time', async () => {
    const failing: EmbeddingCache = {
      get: () => Promise.reject(new Error('cache down')),
      set: () => Promise.reject(new Error('cache down')),
    };
    const app = await createTestApp({ embeddingCache: failing });
    try {
      const { agent, tenantId } = await workspaceWithDocument(app, 'cache-down');
      await search(agent).expect(200);
      await search(agent).expect(200);
      expect(await embedCalls(tenantId)).toBe(2);
    } finally {
      await app.app.close();
    }
  });
});
