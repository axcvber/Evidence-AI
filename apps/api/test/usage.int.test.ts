import type { UsageLimits } from '@evidence/ai';
import { createDb } from '@evidence/db';
import type { MyUsage, UsageReport } from '@evidence/shared';
import { usageMonthOf, usageMonthRange } from '@evidence/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { USAGE_LIMITS } from '../src/usage/usage-limits.module.js';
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

const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });
const app = createDb(testEnv.TEST_DATABASE_URL, { max: 1 });
const auth = createDb(testEnv.TEST_AUTH_DATABASE_URL, { max: 1 });

let t: TestApp;
let limits: UsageLimits;
let tenantId: string;
let otherTenantId: string;
let ownerAgent: Agent;
let ownerId: string;
let admin: JoinedMember;
let editor: JoinedMember;
let viewer: JoinedMember;
let viewerConversationId: string;

const now = new Date();
const lastMonth = new Date(usageMonthRange(usageMonthOf(now)).from.getTime() - 86_400_000);

async function addEvent(
  tenant: string,
  userId: string | null,
  operation: string,
  costUsd: number,
  createdAt = now,
) {
  await owner.db.execute(sql`
    insert into usage_events
      (tenant_id, user_id, operation, provider, model, input_tokens, output_tokens, cost_usd,
       latency_ms, created_at)
    values (${tenant}, ${userId}, ${operation}, 'openai', 'gpt-test', 1000, 100, ${costUsd}, 50,
            ${createdAt})`);
}

/** A conversation with one question and its answer; returns the conversation id. */
async function addTurn(
  tenant: string,
  userId: string,
  answer: {
    status: 'answered' | 'not_found' | 'failed' | 'stopped';
    query: string;
    latencyMs?: number;
    firstTokenMs?: number;
    createdAt?: Date;
  },
): Promise<string> {
  const createdAt = answer.createdAt ?? now;
  const result = await owner.db.execute<{ id: string }>(sql`
    insert into conversations (tenant_id, user_id, title)
    values (${tenant}, ${userId}, ${answer.query}) returning id`);
  const conversationId = result.rows[0]?.id ?? '';
  await owner.db.execute(sql`
    insert into messages (tenant_id, conversation_id, user_id, role, content, created_at)
    values (${tenant}, ${conversationId}, ${userId}, 'user', ${answer.query}, ${createdAt})`);
  await owner.db.execute(sql`
    insert into messages
      (tenant_id, conversation_id, user_id, role, content, status, search_query, latency_ms,
       first_token_ms, created_at)
    values (${tenant}, ${conversationId}, ${userId}, 'assistant', 'An answer.', ${answer.status},
            ${answer.query}, ${answer.latencyMs ?? null}, ${answer.firstTokenMs ?? null},
            ${createdAt})`);
  return conversationId;
}

const report = async (agent: Agent, query = '') =>
  (await agent.get(`/api/usage${query}`).expect(200)).body as UsageReport;

beforeAll(async () => {
  t = await createTestApp();
  limits = t.app.get<UsageLimits>(USAGE_LIMITS);
  ownerAgent = await signUpVerified(t.server, t.emails, uniqueEmail('usage-owner'));
  tenantId = await createWorkspace(ownerAgent, 'Usage', uniqueSlug('usage'));
  ownerId = (await expectSignedIn(ownerAgent)).user.id;
  admin = await inviteAndJoin(t.server, t.emails, ownerAgent, 'admin');
  editor = await inviteAndJoin(t.server, t.emails, ownerAgent, 'editor');
  viewer = await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer');
  const other = await signUpVerified(t.server, t.emails, uniqueEmail('usage-other'));
  otherTenantId = await createWorkspace(other, 'Other usage', uniqueSlug('usage-other'));
  const otherId = (await expectSignedIn(other)).user.id;

  await addEvent(tenantId, ownerId, 'chat.answer', 0.1);
  await addEvent(tenantId, ownerId, 'search.embed', 0.01);
  // Indexing an upload counts for the workspace, not toward the uploader's member limit.
  await addEvent(tenantId, ownerId, 'ingest.embed', 0.05);
  await addEvent(tenantId, null, 'eval.judge', 0.02);
  await addEvent(tenantId, viewer.userId, 'chat.answer', 0.3);
  await addEvent(tenantId, ownerId, 'chat.answer', 5, lastMonth);
  await addEvent(otherTenantId, otherId, 'chat.answer', 7);

  await addTurn(tenantId, ownerId, {
    status: 'answered',
    query: 'How long is parental leave?',
    latencyMs: 1000,
    firstTokenMs: 300,
  });
  await addTurn(tenantId, ownerId, {
    status: 'answered',
    query: 'Who approves expenses?',
    latencyMs: 3000,
    firstTokenMs: 500,
  });
  await addTurn(tenantId, ownerId, {
    status: 'not_found',
    query: 'What is the pet policy?',
    createdAt: new Date(now.getTime() - 60_000),
  });
  viewerConversationId = await addTurn(tenantId, viewer.userId, {
    status: 'not_found',
    query: ' what is the  PET policy? ',
  });
  await addTurn(tenantId, viewer.userId, { status: 'failed', query: 'Tell me about bonuses' });
  await addTurn(tenantId, ownerId, {
    status: 'not_found',
    query: 'An old unanswered question',
    createdAt: lastMonth,
  });
  await addTurn(otherTenantId, otherId, { status: 'not_found', query: 'Canary from another team' });
});

afterAll(async () => {
  limits.workspaceMonthlyUsd = null;
  limits.memberMonthlyUsd = null;
  await owner.db.execute(sql`delete from tenants where id in (${tenantId}, ${otherTenantId})`);
  await Promise.all([owner.pool.end(), app.pool.end(), auth.pool.end()]);
  await t.app.close();
});

describe('GET /usage', () => {
  it("totals this month's spend by category, model, day and member", async () => {
    const body = await report(admin.agent);
    expect(body.month).toBe(usageMonthOf(now));
    expect(body.spend).toMatchObject({ costUsd: 0.48, reservedUsd: 0, calls: 5 });
    expect(body.spend.inputTokens).toBe(5000);
    expect(body.spend.byCategory).toEqual([
      { category: 'questions', costUsd: 0.41, calls: 3, tokens: 3300 },
      { category: 'indexing', costUsd: 0.05, calls: 1, tokens: 1100 },
      { category: 'evals', costUsd: 0.02, calls: 1, tokens: 1100 },
    ]);
    expect(body.spend.byModel).toEqual([
      { provider: 'openai', model: 'gpt-test', costUsd: 0.48, calls: 5, tokens: 5500 },
    ]);
    const today = now.toISOString().slice(0, 10);
    expect(body.spend.daily.at(-1)).toEqual({ date: today, costUsd: 0.48 });
    expect(body.spend.daily).toHaveLength(now.getUTCDate());
    // Members' own questions only: the owner's indexing isn't theirs to count.
    expect(body.members).toEqual([
      { userId: viewer.userId, name: 'viewer member', costUsd: 0.3, level: 'unlimited' },
      { userId: ownerId, name: expect.any(String) as string, costUsd: 0.11, level: 'unlimited' },
    ]);
  });

  it('counts questions and latency from every member, without anyone else', async () => {
    const { questions } = await report(admin.agent);
    expect(questions).toEqual({
      total: 5,
      answered: 2,
      notFound: 2,
      failed: 1,
      stopped: 0,
      latencyP50Ms: 2000,
      latencyP95Ms: 2900,
      firstTokenP95Ms: 490,
    });
  });

  it('lists unanswered questions grouped, as text only, never who asked', async () => {
    const { unanswered } = await report(admin.agent);
    expect(unanswered).toHaveLength(1);
    const [entry] = unanswered;
    expect(Object.keys(entry ?? {}).sort()).toEqual([
      'askers',
      'lastAskedAt',
      'question',
      'timesAsked',
    ]);
    // The latest spelling, trimmed.
    expect(entry).toMatchObject({
      question: 'what is the  PET policy?',
      timesAsked: 2,
      askers: 2,
    });
  });

  it('shows an earlier month on its own', async () => {
    const month = usageMonthOf(lastMonth);
    const body = await report(admin.agent, `?month=${month}`);
    expect(body.spend.costUsd).toBe(5);
    expect(body.spend.daily).toHaveLength(
      new Date(usageMonthRange(month).to.getTime() - 1).getUTCDate(),
    );
    expect(body.unanswered.map((u) => u.question)).toEqual(['An old unanswered question']);
    expect(body.questions.total).toBe(1);
    await admin.agent.get('/api/usage?month=2026-13').expect(400);
  });

  it('warns at 80% of the limits and marks them exceeded at 100%', async () => {
    try {
      limits.memberMonthlyUsd = 0.36; // the viewer's 0.30 is 83%
      for (const [limit, level] of [
        [0.61, 'ok'],
        [0.6, 'warning'],
        [0.48, 'exceeded'],
      ] as const) {
        limits.workspaceMonthlyUsd = limit;
        const body = await report(admin.agent);
        expect(body.workspaceLevel).toBe(level);
        expect(body.limits).toEqual({ workspaceMonthlyUsd: limit, memberMonthlyUsd: 0.36 });
      }
      const { members } = await report(admin.agent);
      expect(members.map((m) => m.level)).toEqual(['warning', 'ok']);
    } finally {
      limits.workspaceMonthlyUsd = null;
      limits.memberMonthlyUsd = null;
    }
  });

  it('is for admins and owners only', async () => {
    await report(ownerAgent);
    for (const member of [editor, viewer]) {
      const res = await member.agent.get('/api/usage').expect(403);
      expect(res.body).toMatchObject({ code: 'INSUFFICIENT_ROLE' });
    }
  });
});

describe('GET /usage/me', () => {
  it("gives any member their own spend and only the workspace's level", async () => {
    try {
      limits.workspaceMonthlyUsd = 0.5;
      limits.memberMonthlyUsd = 0.3;
      const res = await viewer.agent.get('/api/usage/me').expect(200);
      const body = res.body as MyUsage;
      expect(body.member).toEqual({ spentUsd: 0.3, limitUsd: 0.3, level: 'exceeded' });
      expect(body.workspace).toEqual({ level: 'warning' });
      expect(body.resetsAt).toBe(usageMonthRange(usageMonthOf(now)).to.toISOString());
      const editorUsage = (await editor.agent.get('/api/usage/me').expect(200)).body as MyUsage;
      expect(editorUsage.member).toEqual({ spentUsd: 0, limitUsd: 0.3, level: 'ok' });
    } finally {
      limits.workspaceMonthlyUsd = null;
      limits.memberMonthlyUsd = null;
    }
  });
});

describe('the read path over messages (migration 0018)', () => {
  it('returns nothing without a tenant context', async () => {
    const stats = await app.db.execute<{ questions: string }>(
      sql`select questions from usage_question_stats('-infinity', 'infinity')`,
    );
    expect(Number(stats.rows[0]?.questions)).toBe(0);
    const unanswered = await app.db.execute(
      sql`select * from usage_unanswered_questions('-infinity', 'infinity', 50)`,
    );
    expect(unanswered.rows).toEqual([]);
  });

  it('is executable by the app role only', async () => {
    await expect(
      auth.db.execute(sql`select * from usage_question_stats('-infinity', 'infinity')`),
    ).rejects.toMatchObject({ cause: { code: '42501' } }); // insufficient_privilege
  });

  it("drops a deleted conversation's question", async () => {
    await viewer.agent.delete(`/api/conversations/${viewerConversationId}`).expect(200);
    const body = await report(admin.agent);
    expect(body.questions.notFound).toBe(1);
    expect(body.unanswered).toEqual([
      expect.objectContaining({ question: 'What is the pet policy?', timesAsked: 1, askers: 1 }),
    ]);
  });
});
