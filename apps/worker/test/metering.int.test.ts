import {
  CostLimitExceededError,
  createFakeChatProviders,
  EmptyAnswerError,
  fakeCitationJudge,
  generateObjectForTenant,
  InvalidModelOutputError,
  verifyCitations,
  createModelRegistry,
  fakeProviderError,
  FakeChatBehaviour,
  generateTextForTenant,
  meteredCall,
  MeteredCallContext,
  NO_USAGE_LIMITS,
  UsageLimits,
  releaseBudget,
  reserveBudget,
  assertWithinLimit,
  RESERVATION_TTL_MS,
  StreamInterruptedError,
  streamTextForTenant,
  withUsageMetadata,
} from '@evidence/ai';
import type { ChatModelId } from '@evidence/shared';
import { createDb } from '@evidence/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testEnv } from './support/env.js';

// meteredCall lives in packages/ai; it is tested here, where the test database is configured.
const id = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const tenant = id('3e7e9a');
const neighbour = id('3e7e9b');
const alice = id('a11ce0'); // members of `tenant`
const bob = id('b0b000');

/** $1 a month per workspace; no member limit unless a test sets one. */
const LIMITS: UsageLimits = { workspaceMonthlyUsd: 1, memberMonthlyUsd: null };

const app = createDb(testEnv.TEST_DATABASE_URL, { max: 1 });
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });

const context = (estimatedCostUsd: number): MeteredCallContext => ({
  tenantId: tenant,
  limits: LIMITS,
  operation: 'test.call',
  provider: 'openai',
  model: 'text-embedding-3-small',
  estimatedCostUsd,
  metadata: { test: true },
});

/** A call billed for `tokens` input tokens of text-embedding-3-small ($0.02 per million). */
const call = (tokens: number) => () => Promise.resolve({ value: 'done', inputTokens: tokens });

async function spend(tenantId: string, usd: number, createdAt = sql`now()`) {
  await owner.db.execute(sql`
    insert into usage_events (tenant_id, operation, provider, model, cost_usd, latency_ms, created_at)
    values (${tenantId}, 'seed', 'openai', 'text-embedding-3-small', ${usd}, 1, ${createdAt})
  `);
}

async function events(tenantId: string) {
  const { rows } = await owner.db.execute<{
    operation: string;
    input_tokens: number;
    cost_usd: string;
    latency_ms: number;
  }>(sql`
    select operation, input_tokens, cost_usd, latency_ms from usage_events
    where tenant_id = ${tenantId} and operation <> 'seed' order by id
  `);
  return rows;
}

beforeAll(async () => {
  await owner.db.execute(sql`delete from tenants where id in ${[tenant, neighbour]}`);
  await owner.db.execute(sql`delete from users where id in ${[alice, bob]}`);
  await owner.db.execute(sql`
    insert into tenants (id, name, slug) values
      (${tenant}, 'Metered', 'metered'), (${neighbour}, 'Neighbour', 'metered-neighbour')
  `);
  await owner.db.execute(sql`
    insert into users (id, name, email) values
      (${alice}, 'Alice', 'metered-alice@test.example'), (${bob}, 'Bob', 'metered-bob@test.example')
  `);
});

/** Reservations still held for the test tenants. */
async function reservations(): Promise<number> {
  const { rows } = await owner.db.execute<{ n: number }>(
    sql`select count(*)::int as n from cost_reservations where tenant_id in ${[tenant, neighbour]}`,
  );
  return rows[0]?.n ?? 0;
}

beforeEach(async () => {
  // Owner-only cleanup: the app role can't delete usage events.
  await owner.db.execute(sql`delete from usage_events where tenant_id in ${[tenant, neighbour]}`);
  await owner.db.execute(
    sql`delete from cost_reservations where tenant_id in ${[tenant, neighbour]}`,
  );
});

// Every call in this file (recorded, failed, fallen back, aborted, refused) must give its
// reserved budget back: a leak would silently shrink the workspace's limit for 15 minutes.
afterEach(async () => {
  expect(await reservations()).toBe(0);
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where id in ${[tenant, neighbour]}`);
  await owner.db.execute(sql`delete from users where id in ${[alice, bob]}`);
  await Promise.all([app.pool.end(), owner.pool.end()]);
});

describe('meteredCall', () => {
  it('records the tokens, cost and latency of the call', async () => {
    expect(await meteredCall(app.db, context(0.001), call(50_000))).toBe('done');

    const [event] = await events(tenant);
    expect(event).toMatchObject({ operation: 'test.call', input_tokens: 50_000 });
    expect(Number(event?.cost_usd)).toBeCloseTo(0.001, 6);
    expect(event?.latency_ms).toBeGreaterThanOrEqual(0);
  });

  it('records an explicit cost for calls not priced by tokens (e.g. rerank)', async () => {
    const value = await meteredCall(app.db, context(0.004), () =>
      Promise.resolve({ value: 'ranked', inputTokens: 0, costUsd: 0.004 }),
    );
    expect(value).toBe('ranked');
    const [event] = await events(tenant);
    expect(event).toMatchObject({ input_tokens: 0 });
    expect(Number(event?.cost_usd)).toBeCloseTo(0.004, 6);
  });

  it('refuses a call that would exceed the monthly limit, and records nothing', async () => {
    await spend(tenant, 0.95);
    let called = false;

    await expect(
      meteredCall(app.db, context(0.1), () => {
        called = true;
        return call(1)();
      }),
    ).rejects.toBeInstanceOf(CostLimitExceededError);
    expect(called).toBe(false);
    expect(await events(tenant)).toEqual([]);
  });

  it('allows a call that fits exactly within the limit', async () => {
    await spend(tenant, 0.9);
    await expect(meteredCall(app.db, context(0.1), call(1))).resolves.toBe('done');
  });

  it("doesn't count last month's spend", async () => {
    await spend(tenant, 5, sql`date_trunc('month', now()) - interval '1 day'`);
    await expect(meteredCall(app.db, context(0.1), call(1))).resolves.toBe('done');
  });

  it("doesn't count another workspace's spend", async () => {
    await spend(neighbour, 5);
    await expect(meteredCall(app.db, context(0.1), call(1))).resolves.toBe('done');
  });

  it('refuses calls for a workspace that does not exist, before calling the provider', async () => {
    let called = false;
    await expect(
      meteredCall(app.db, { ...context(0), tenantId: id('3e7e9c') }, () => {
        called = true;
        return call(1)();
      }),
    ).rejects.toThrow();
    expect(called).toBe(false);
  });

  it('does not record a call that failed', async () => {
    await expect(
      meteredCall(app.db, context(0.001), () => Promise.reject(new Error('provider down'))),
    ).rejects.toThrow('provider down');
    expect(await events(tenant)).toEqual([]);
  });
});

describe('cost reservations', () => {
  const reserve = (usd: number) =>
    reserveBudget(app.db, {
      tenantId: tenant,
      limits: LIMITS,
      operation: 'test.call',
      estimatedCostUsd: usd,
    }).then((r) => {
      if (!r) throw new Error('expected a reservation');
      return r;
    });

  it('never lets concurrent calls together exceed the limit', async () => {
    // $1.00 limit: of ten concurrent $0.15 reservations, exactly six fit.
    const settled = await Promise.allSettled(Array.from({ length: 10 }, () => reserve(0.15)));
    const held = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    expect(held).toHaveLength(6);
    for (const r of settled) {
      if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(CostLimitExceededError);
    }
    await Promise.all(held.map((r) => releaseBudget(app.db, r)));
  });

  it('counts reserved budget in the check before a chat turn', async () => {
    const held = await reserve(0.9);
    await expect(
      assertWithinLimit(app.db, { tenantId: tenant, limits: LIMITS, estimatedCostUsd: 0.2 }),
    ).rejects.toBeInstanceOf(CostLimitExceededError);
    await releaseBudget(app.db, held);
    await assertWithinLimit(app.db, { tenantId: tenant, limits: LIMITS, estimatedCostUsd: 0.2 });
  });

  it('moves the estimate from reserved to spent when the call records its usage', async () => {
    let during = -1;
    await meteredCall(app.db, context(0.5), async () => {
      during = await reservations();
      return { value: 'done', inputTokens: 1_000 };
    });
    expect(during).toBe(1);
    expect(await events(tenant)).toHaveLength(1);
  });

  it('gives the budget back when the call fails', async () => {
    await expect(
      meteredCall(app.db, context(0.5), () => Promise.reject(new Error('provider down'))),
    ).rejects.toThrow('provider down');
    expect(await events(tenant)).toHaveLength(0);
  });

  it('stops counting a reservation once it expires (its process died mid-call)', async () => {
    const expired = new Date(Date.now() - 1_000).toISOString();
    await owner.db.execute(sql`
      insert into cost_reservations (tenant_id, operation, amount_usd, expires_at)
      values (${tenant}, 'test.dead', 0.9, ${expired})`);
    const held = await reserve(0.5);
    // The expired one was cleaned up when this one was taken.
    expect(await reservations()).toBe(1);
    await releaseBudget(app.db, held);
    expect(RESERVATION_TTL_MS).toBe(15 * 60_000);
  });

  it("doesn't count another workspace's reservations", async () => {
    const theirs = await reserveBudget(app.db, {
      tenantId: neighbour,
      limits: LIMITS,
      operation: 'test.call',
      estimatedCostUsd: 0.9,
    });
    const mine = await reserve(0.9);
    await Promise.all([releaseBudget(app.db, theirs), releaseBudget(app.db, mine)]);
  });
});

describe('member usage limits', () => {
  /** $1 per workspace, $0.30 per member. */
  const limits: UsageLimits = { workspaceMonthlyUsd: 1, memberMonthlyUsd: 0.3 };
  const asMember = (
    userId: string,
    usd: number,
    operation = 'chat.answer',
  ): MeteredCallContext => ({
    ...context(usd),
    limits,
    userId,
    operation,
  });

  async function spendAs(userId: string, usd: number, operation = 'chat.answer') {
    await owner.db.execute(sql`
      insert into usage_events (tenant_id, user_id, operation, provider, model, cost_usd, latency_ms)
      values (${tenant}, ${userId}, ${operation}, 'openai', 'gpt-6.2-sol', ${usd}, 1)`);
  }

  // Seeded spend has operation 'seed' elsewhere; these rows are the members' own.
  beforeEach(async () => {
    await owner.db.execute(sql`delete from usage_events where tenant_id = ${tenant}`);
  });

  it("refuses a member's question once their own spend reaches their limit, not another's", async () => {
    await spendAs(alice, 0.25);
    const refused = meteredCall(app.db, asMember(alice, 0.1), call(1));
    await expect(refused).rejects.toBeInstanceOf(CostLimitExceededError);
    await expect(refused).rejects.toMatchObject({ scope: 'member' });
    await expect(meteredCall(app.db, asMember(bob, 0.1), call(1))).resolves.toBe('done');
  });

  it('still applies the workspace limit to every member', async () => {
    await spendAs(bob, 0.25);
    await spend(tenant, 0.7); // system work: the workspace is at $0.95
    await expect(meteredCall(app.db, asMember(alice, 0.1), call(1))).rejects.toMatchObject({
      scope: 'workspace',
    });
  });

  it("doesn't count indexing of a member's uploads toward their own limit", async () => {
    await spendAs(alice, 0.29, 'ingest.embed');
    // Their question still fits: uploads count only toward the workspace.
    await expect(meteredCall(app.db, asMember(alice, 0.2), call(1))).resolves.toBe('done');
    // And indexing on their behalf isn't stopped by the member limit.
    await spendAs(alice, 0.29);
    await expect(meteredCall(app.db, asMember(alice, 0.2, 'ingest.embed'), call(1))).resolves.toBe(
      'done',
    );
  });

  it("never lets one member's concurrent calls together exceed their limit", async () => {
    const settled = await Promise.allSettled(
      Array.from({ length: 6 }, () => reserveBudget(app.db, asMember(alice, 0.1))),
    );
    const held = settled.flatMap((r) => (r.status === 'fulfilled' && r.value ? [r.value] : []));
    expect(held).toHaveLength(3);
    await Promise.all(held.map((r) => releaseBudget(app.db, r)));
  });

  it('reserves and refuses nothing without limits (development)', async () => {
    await spend(tenant, 500);
    const reservation = await reserveBudget(app.db, {
      ...asMember(alice, 10),
      limits: NO_USAGE_LIMITS,
    });
    expect(reservation).toBeNull();
    await expect(
      meteredCall(app.db, { ...asMember(alice, 10), limits: NO_USAGE_LIMITS }, call(1)),
    ).resolves.toBe('done');
  });
});

describe('generateTextForTenant', () => {
  const messages = [{ role: 'user' as const, content: 'How many weeks of leave?' }];

  function generate(behaviours: Partial<Record<ChatModelId, FakeChatBehaviour>> = {}) {
    const fake = createFakeChatProviders(behaviours);
    const registry = createModelRegistry(fake.providers);
    const run = () =>
      generateTextForTenant(
        app.db,
        registry,
        { tenantId: tenant, limits: LIMITS },
        { model: 'openai:gpt-6.2-sol', messages, maxOutputTokens: 200, maxRetries: 0 },
      );
    return { run, calls: fake.calls };
  }

  async function chatEvents() {
    const { rows } = await owner.db.execute<{
      provider: string;
      model: string;
      input_tokens: number;
      output_tokens: number;
      cost_usd: string;
    }>(sql`
      select provider, model, input_tokens, output_tokens, cost_usd from usage_events
      where tenant_id = ${tenant} and operation = 'chat.generate' order by id`);
    return rows;
  }

  it('records the input and output tokens and their cost', async () => {
    const result = await generate({ 'openai:gpt-6.2-sol': { text: 'Sixteen weeks.' } }).run();

    expect(result).toMatchObject({
      text: 'Sixteen weeks.',
      model: 'openai:gpt-6.2-sol',
      fellBack: false,
    });
    const [event] = await chatEvents();
    expect(event).toMatchObject({
      provider: 'openai',
      model: 'gpt-6.2-sol',
      input_tokens: result.inputTokens,
      output_tokens: result.outputTokens,
    });
    // $2 per million in, $10 per million out.
    expect(Number(event?.cost_usd)).toBeCloseTo(
      (result.inputTokens * 2 + result.outputTokens * 10) / 1_000_000,
      6,
    );
  });

  it('falls back to another provider when the first is down, recording only the answer', async () => {
    const { run, calls } = generate({ 'openai:gpt-6.2-sol': { error: fakeProviderError(503) } });

    const result = await run();

    expect(result).toMatchObject({ model: 'google:gemini-4-hydrogen', fellBack: true });
    expect(calls).toEqual(['openai:gpt-6.2-sol', 'google:gemini-4-hydrogen']);
    expect((await chatEvents()).map((e) => e.provider)).toEqual(['google']);
  });

  it('does not fall back on a bad request', async () => {
    const { run, calls } = generate({ 'openai:gpt-6.2-sol': { error: fakeProviderError(400) } });
    await expect(run()).rejects.toThrow(/400/);
    expect(calls).toEqual(['openai:gpt-6.2-sol']);
    expect(await chatEvents()).toEqual([]);
  });

  it('stops at the cost limit without calling any model', async () => {
    await spend(tenant, 1);
    const { run, calls } = generate();
    await expect(run()).rejects.toBeInstanceOf(CostLimitExceededError);
    expect(calls).toEqual([]);
  });

  it('fails when every model is down', async () => {
    const down = { error: fakeProviderError(503) };
    const { run, calls } = generate({
      'openai:gpt-6.2-sol': down,
      'google:gemini-4-hydrogen': down,
      'xai:grok-4.7': down,
      'openai:gpt-6-luna': down,
    });
    await expect(run()).rejects.toThrow(/503/);
    expect(calls).toHaveLength(4);
    expect(await chatEvents()).toEqual([]);
  });
});

describe('streamTextForTenant', () => {
  const messages = [{ role: 'user' as const, content: 'How many weeks of leave?' }];

  function stream(
    behaviours: Partial<Record<ChatModelId, FakeChatBehaviour>> = {},
    abortSignal?: AbortSignal,
  ) {
    const fake = createFakeChatProviders(behaviours);
    const registry = createModelRegistry(fake.providers);
    const deltas: string[] = [];
    const run = () =>
      streamTextForTenant(
        app.db,
        registry,
        { tenantId: tenant, limits: LIMITS },
        {
          model: 'openai:gpt-6.2-sol',
          messages,
          maxOutputTokens: 200,
          maxRetries: 0,
          operation: 'chat.answer',
          abortSignal,
          onText: (delta) => deltas.push(delta),
        },
      );
    return { run, calls: fake.calls, deltas };
  }

  async function answerEvents() {
    const { rows } = await owner.db.execute<{
      provider: string;
      input_tokens: number;
      output_tokens: number;
      metadata: Record<string, unknown>;
    }>(sql`
      select provider, input_tokens, output_tokens, metadata from usage_events
      where tenant_id = ${tenant} and operation = 'chat.answer' order by id`);
    return rows;
  }

  it('streams the text and records the usage the provider reports, with the usage scope', async () => {
    const { run, deltas } = stream({ 'openai:gpt-6.2-sol': { text: 'Sixteen weeks [1].' } });

    const result = await withUsageMetadata({ messageId: 'm-1' }, run);

    expect(deltas.join('')).toBe('Sixteen weeks [1].');
    expect(deltas.length).toBeGreaterThan(1);
    expect(result).toMatchObject({ text: 'Sixteen weeks [1].', fellBack: false, aborted: false });
    const [event] = await answerEvents();
    expect(event).toMatchObject({
      provider: 'openai',
      input_tokens: result.inputTokens,
      output_tokens: result.outputTokens,
    });
    expect(event?.metadata).toMatchObject({ messageId: 'm-1', model: 'openai:gpt-6.2-sol' });
  });

  it('falls back to another provider when the first is down before any text', async () => {
    const { run, calls } = stream({ 'openai:gpt-6.2-sol': { error: fakeProviderError(429) } });

    const result = await run();

    expect(result).toMatchObject({ model: 'google:gemini-4-hydrogen', fellBack: true });
    expect(calls).toEqual(['openai:gpt-6.2-sol', 'google:gemini-4-hydrogen']);
    expect((await answerEvents()).map((e) => e.provider)).toEqual(['google']);
  });

  it('falls back when a model finishes without text, recording the billed empty attempt', async () => {
    const { run, calls } = stream({ 'openai:gpt-6.2-sol': { text: '' } });

    const result = await run();

    expect(result).toMatchObject({ model: 'google:gemini-4-hydrogen', fellBack: true });
    expect(calls).toEqual(['openai:gpt-6.2-sol', 'google:gemini-4-hydrogen']);
    expect((await answerEvents()).map((e) => e.provider)).toEqual(['openai', 'google']);
  });

  it('fails with EmptyAnswerError when no model writes any text', async () => {
    const empty = { text: '' };
    const { run } = stream({
      'openai:gpt-6.2-sol': empty,
      'google:gemini-4-hydrogen': empty,
      'xai:grok-4.7': empty,
      'openai:gpt-6-luna': empty,
    });
    await expect(run()).rejects.toBeInstanceOf(EmptyAnswerError);
  });

  it('falls back when a model writes nothing in time, recording an estimate', async () => {
    const fake = createFakeChatProviders({
      'openai:gpt-6.2-sol': { text: 'slow answer', chunkDelayMs: 300 },
    });
    const deltas: string[] = [];

    const result = await streamTextForTenant(
      app.db,
      createModelRegistry(fake.providers),
      { tenantId: tenant, limits: LIMITS },
      {
        model: 'openai:gpt-6.2-sol',
        messages,
        maxOutputTokens: 200,
        maxRetries: 0,
        operation: 'chat.answer',
        firstTextTimeoutMs: 100,
        onText: (delta) => deltas.push(delta),
      },
    );

    expect(result).toMatchObject({
      model: 'google:gemini-4-hydrogen',
      fellBack: true,
      aborted: false,
    });
    expect(deltas.join('')).toBe(result.text);
    const events = await answerEvents();
    expect(events.map((e) => e.provider)).toEqual(['openai', 'google']);
    expect(events[0]?.metadata).toMatchObject({ estimated: true, aborted: true });
  });

  it('does not fall back once text has been sent, and records an estimate', async () => {
    const { run, calls, deltas } = stream({
      'openai:gpt-6.2-sol': { text: 'Sixteen weeks', failAfterText: fakeProviderError(503) },
    });

    const error = await run().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(StreamInterruptedError);
    expect((error as StreamInterruptedError).text).toBe('Sixteen weeks');
    expect(deltas.join('')).toBe('Sixteen weeks');
    expect(calls).toEqual(['openai:gpt-6.2-sol']);
    const [event] = await answerEvents();
    expect(event?.metadata).toMatchObject({ estimated: true, failed: true });
  });

  it('stops when aborted, keeping the partial text and recording an estimate', async () => {
    const controller = new AbortController();
    const { run, deltas } = stream(
      { 'openai:gpt-6.2-sol': { text: 'one two three four five six', chunkDelayMs: 20 } },
      controller.signal,
    );
    const pending = run();
    await new Promise((resolve) => setTimeout(resolve, 70));
    controller.abort();

    const result = await pending;

    expect(result.aborted).toBe(true);
    expect(result.text).toBe(deltas.join(''));
    expect(result.text.length).toBeLessThan('one two three four five six'.length);
    const [event] = await answerEvents();
    expect(event?.metadata).toMatchObject({ estimated: true, aborted: true });
  });

  it('stops at the cost limit without calling any model', async () => {
    await spend(tenant, 1);
    const { run, calls } = stream();
    await expect(run()).rejects.toBeInstanceOf(CostLimitExceededError);
    expect(calls).toEqual([]);
  });
});

describe('generateObjectForTenant', () => {
  const schema = z.object({ answer: z.number() });

  function generate(behaviours: Partial<Record<ChatModelId, FakeChatBehaviour>>) {
    const fake = createFakeChatProviders(behaviours);
    const run = () =>
      generateObjectForTenant(
        app.db,
        createModelRegistry(fake.providers),
        { tenantId: tenant, limits: LIMITS },
        {
          model: 'openai:gpt-6-luna',
          messages: [{ role: 'user', content: 'What is 6 times 7?' }],
          schema,
          schemaName: 'answer',
          maxOutputTokens: 50,
          maxRetries: 0,
          operation: 'test.object',
        },
      );
    return { run, calls: fake.calls };
  }

  async function objectEvents() {
    const { rows } = await owner.db.execute<{
      provider: string;
      metadata: Record<string, unknown>;
    }>(
      sql`select provider, metadata from usage_events
          where tenant_id = ${tenant} and operation = 'test.object' order by id`,
    );
    return rows;
  }

  it('returns the object, validated by the schema', async () => {
    const { run } = generate({ 'openai:gpt-6-luna': { text: '{"answer":42}' } });
    expect((await run()).object).toEqual({ answer: 42 });
  });

  it('records unusable output (billed) and lets the next model try', async () => {
    const { run, calls } = generate({
      'openai:gpt-6-luna': { text: '{"answer":"forty-two"}' },
      'google:gemini-4-hydrogen': { text: '{"answer":42}' },
    });

    const result = await run();

    expect(result).toMatchObject({ object: { answer: 42 }, model: 'google:gemini-4-hydrogen' });
    expect(calls).toEqual(['openai:gpt-6-luna', 'google:gemini-4-hydrogen']);
    const events = await objectEvents();
    expect(events.map((e) => e.provider)).toEqual(['openai', 'google']);
    expect(events[0]?.metadata).toMatchObject({ invalidOutput: true });
  });

  it('fails when no model gives usable output', async () => {
    const bad = { text: 'not json' };
    const { run } = generate({
      'openai:gpt-6-luna': bad,
      'google:gemini-4-hydrogen': bad,
      'xai:grok-4.7': bad,
      'openai:gpt-6.2-sol': bad,
    });
    await expect(run()).rejects.toBeInstanceOf(InvalidModelOutputError);
  });
});

describe('verifyCitations', () => {
  const sources = [1, 2, 3].map((n) => ({
    n,
    chunkId: id(`c17e${String(n)}`),
    title: `Doc ${String(n)}`,
    headingPath: [],
    pageStart: null,
    pageEnd: null,
    text: `Passage ${String(n)}.`,
  }));

  function verify(answer: string, judge: FakeChatBehaviour) {
    const fake = createFakeChatProviders({ 'openai:gpt-6-luna': judge });
    const run = () =>
      verifyCitations(
        app.db,
        createModelRegistry(fake.providers),
        { tenantId: tenant, limits: LIMITS },
        {
          question: 'How long is leave?',
          answer,
          sources,
          model: 'openai:gpt-6.2-sol',
          maxRetries: 0,
        },
      );
    return { run, calls: fake.calls };
  }

  it('judges every citation in one call with the fast model', async () => {
    const { run, calls } = verify(
      'Leave is 16 weeks [1][2]. It is paid. [3] Which country?',
      fakeCitationJudge('supported', (cites) => cites.filter((n) => n !== 2)),
    );

    const result = await run();

    expect(calls).toEqual(['openai:gpt-6-luna']);
    expect(result.check).toBe('verified');
    expect(result.uncitedSentences).toBe(1);
    expect(result.citations.map((c) => [c.n, c.verdict, c.chunkId])).toEqual([
      [1, 'supported', sources[0]?.chunkId],
      [2, 'unsupported', sources[1]?.chunkId],
      [3, 'supported', sources[2]?.chunkId],
    ]);
    expect(result.citations[0]).toMatchObject({ sentenceStart: 0, reason: 'fake supported' });
  });

  it('marks numbers that match no source without calling a model', async () => {
    const { run, calls } = verify('Odd claim [9].', fakeCitationJudge());
    const result = await run();
    expect(calls).toEqual([]);
    expect(result.citations).toEqual([
      expect.objectContaining({ n: 9, verdict: 'invalid_source', chunkId: null }),
    ]);
  });

  it('needs no check when nothing is cited', async () => {
    const { run, calls } = verify('Which country are you in?', fakeCitationJudge());
    expect(await run()).toMatchObject({ check: 'not_needed', citations: [] });
    expect(calls).toEqual([]);
  });

  it('leaves citations unverified when the check fails, without throwing', async () => {
    const { run } = verify('Leave is 16 weeks [1].', { error: fakeProviderError(400) });
    const result = await run();
    expect(result.check).toBe('failed');
    expect(result.citations.map((c) => c.verdict)).toEqual(['unverified']);
  });
});
