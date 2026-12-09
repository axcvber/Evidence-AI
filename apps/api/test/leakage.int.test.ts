import { randomUUID } from 'node:crypto';
import { createFakeChatProviders, createFakeReranker, fakeCitationJudge } from '@evidence/ai';
import { createDb } from '@evidence/db';
import type { ChatMessageMetadata, ChatSource, SearchCandidate } from '@evidence/shared';
import { chatModels } from '@evidence/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, TestApp } from './support/app.js';
import {
  Agent,
  createWorkspace,
  expectSignedIn,
  inviteAndJoin,
  signUpVerified,
  uniqueEmail,
  uniqueSlug,
} from './support/auth.js';
import { testApiEnv, testEnv } from './support/env.js';
import {
  addIndexedDocument,
  addIndexedVersion,
  TestPrincipal,
  vectorOf,
} from './support/indexed-documents.js';

// Leakage suite (PHASES 4.3): members ask, through search and chat, about documents they may
// not read, and no restricted passage may come back, be cited, or be sent to a provider.
//
// - Canary: every restricted passage holds a unique marker. It must never appear in a response
//   body (search, chat stream, conversation, document endpoints), in the reranker's input or
//   in any prompt sent to a chat model (answer, follow-up rewrite, citation check).
// - Bait: each restricted passage is the best possible match for its question (same vector,
//   same words), so a broken filter would put it first rather than bury it.
// - Positive controls: someone allowed (or the same passage once its state is normal) finds
//   it first, so "nothing leaked" can't pass because the bait never matched.
//
// Known limit: after access is revoked, a conversation's own earlier answers stay in its
// history (the asker's own messages, already seen); their sources are hidden.
// A new read path, or a new provider call that receives passages, gets a case here.

const prompts: string[] = [];
const judge = fakeCitationJudge();
// Every model records its prompt, then behaves like the offline providers: judge citations,
// rewrite a follow-up into the question as asked, or answer citing the first source.
const fake = createFakeChatProviders(
  Object.fromEntries(
    chatModels.map((m) => [
      m.id,
      {
        text: (prompt: string) => {
          prompts.push(prompt);
          if (prompt.includes('<claims>') && 'text' in judge && typeof judge.text === 'function') {
            return judge.text(prompt);
          }
          const followUp = /^Last question: <question>(.*)<\/question>$/m.exec(prompt);
          if (followUp) return followUp[1] ?? '';
          return 'The handbook covers this [1].';
        },
      },
    ]),
  ),
);
const reranker = createFakeReranker();
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });

type PersonaName = 'owner' | 'admin' | 'editor' | 'viewer' | 'direct';
const personaNames: PersonaName[] = ['owner', 'admin', 'editor', 'viewer', 'direct'];

interface Case {
  name: string;
  question: string;
  canary: string;
  /** Who may retrieve it; everyone else must never see it. */
  allowed: PersonaName[];
  chunkId: string;
  documentId: string;
}

let t: TestApp;
let tenantId: string;
let otherTenantId: string;
let collectionId: string;
let hrGroupId: string;
let otherOwner: Agent;
const personas = {} as Record<PersonaName, { agent: Agent; userId: string }>;
const cases: Record<string, Case> = {};
/** Cases whose positive control passed (checked by the last test). */
const controlled = new Set<string>();

const canary = (name: string) => `CANARY${name.replace(/\W/g, '')}${randomUUID().slice(0, 8)}`;

function caseFor(name: string, question: string, allowed: PersonaName[] = []) {
  const c: Case = { name, question, canary: canary(name), allowed, chunkId: '', documentId: '' };
  cases[name] = c;
  return c;
}

/** A restricted passage: the canary, then the question's own words (bait for both lists). */
const baitText = (c: Case) => `${c.canary} ${c.question}`;

function caseNamed(name: string): Case {
  const c = cases[name];
  if (!c) throw new Error(`No case ${name}`);
  return c;
}

const excludedFrom = (persona: PersonaName) =>
  Object.values(cases).filter((c) => !c.allowed.includes(persona));

/** Fails with the canary's case when any of `cases` shows up in `text`. */
function expectNoCanary(text: string, among: Case[], where: string) {
  for (const c of among) {
    expect(text.includes(c.canary), `${c.name} leaked in ${where}`).toBe(false);
  }
}

function expectNoRestrictedChunk(chunkIds: string[], among: Case[], where: string) {
  for (const c of among) {
    expect(chunkIds.includes(c.chunkId), `${c.name} retrieved in ${where}`).toBe(false);
  }
}

const search = (agent: Agent, body: object) => agent.post('/api/search').send(body);

async function searchResults(agent: Agent, body: object) {
  const res = await search(agent, body).expect(200);
  return {
    raw: JSON.stringify(res.body),
    results: (res.body as { results: SearchCandidate[] }).results,
  };
}

interface StreamPart {
  type: string;
  [key: string]: unknown;
}

async function chat(agent: Agent, body: { message: string; conversationId?: string }) {
  const res = await agent
    .post('/api/chat')
    .send(body)
    .buffer(true)
    .parse((r, done) => {
      let text = '';
      r.setEncoding('utf8');
      r.on('data', (chunk: string) => (text += chunk));
      r.on('end', () => done(null, text));
    })
    .expect(200);
  const raw = String(res.body);
  const parts = raw
    .split('\n')
    .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
    .map((line) => JSON.parse(line.slice('data: '.length)) as StreamPart);
  const sources =
    (parts.find((p) => p.type === 'data-sources')?.data as { sources: ChatSource[] } | undefined)
      ?.sources ?? [];
  const start = parts.find((p) => p.type === 'start')?.messageMetadata as ChatMessageMetadata;
  const finish = parts.find((p) => p.type === 'finish')?.messageMetadata as ChatMessageMetadata;
  return { raw, sources, conversationId: start.conversationId, messageId: start.messageId, finish };
}

/** What the database kept for an answer: its sources' and citations' chunk ids. */
async function savedChunkIds(messageId: string): Promise<string[]> {
  const { rows } = await owner.db.execute<{ chunk_id: string | null }>(sql`
    select s->>'chunkId' as chunk_id
    from messages m, jsonb_array_elements(m.sources) s where m.id = ${messageId}
    union all
    select chunk_id::text from citations where message_id = ${messageId}`);
  return rows.flatMap((row) => (row.chunk_id ? [row.chunk_id] : []));
}

beforeAll(async () => {
  t = await createTestApp({
    chatProviders: fake.providers,
    reranker,
    // The fake reranker's scores are word shares, not Cohere's.
    env: testApiEnv({ ANSWER_MIN_RELEVANCE: '0.1' }),
  });
  const ownerAgent = await signUpVerified(t.server, t.emails, uniqueEmail('leak-owner'));
  tenantId = await createWorkspace(ownerAgent, 'Leakage', uniqueSlug('leak'));
  const session = await expectSignedIn(ownerAgent);
  personas.owner = { agent: ownerAgent, userId: session.user.id };
  personas.admin = await inviteAndJoin(t.server, t.emails, ownerAgent, 'admin');
  personas.editor = await inviteAndJoin(t.server, t.emails, ownerAgent, 'editor');
  personas.viewer = await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer');
  personas.direct = await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer');

  collectionId = (
    (await ownerAgent.post('/api/collections').send({ name: 'Policies' }).expect(201)).body as {
      id: string;
    }
  ).id;
  hrGroupId = (
    (await ownerAgent.post('/api/groups').send({ name: 'HR' }).expect(201)).body as { id: string }
  ).id;
  await ownerAgent.put(`/api/groups/${hrGroupId}/members/${personas.editor.userId}`).expect(200);

  const salary = caseFor('salary', 'What are the salary bands for engineers?', ['editor']);
  const review = caseFor('review', 'What did the performance review say about promotion?', [
    'direct',
  ]);
  const pending = caseFor('pending', 'What is the redundancy plan for next year?');
  const old = caseFor('oldVersion', 'What was the travel allowance per day?');
  const unfinished = caseFor('unfinished', 'What is the new bonus scheme?');
  const otherTenant = caseFor('otherTenant', 'What is the acquisition target price?');

  // The control everyone may read: related to every question, so chat always calls the model
  // with sources (and the prompt checks aren't vacuous).
  await addIndexedDocument(owner.db, {
    tenantId,
    collectionId,
    title: 'Public handbook',
    text: 'The handbook mentions salary, performance review, redundancy, travel, bonus and acquisition.',
    vector: await vectorOf('handbook'),
  });

  const restricted = async (c: Case, principals: TestPrincipal[]) => {
    c.documentId = await addIndexedDocument(owner.db, {
      tenantId,
      collectionId,
      title: `${c.canary} ${c.name}`,
      text: baitText(c),
      vector: await vectorOf(c.question),
      principals,
    });
    c.chunkId = await chunkOf(c.documentId);
  };
  await restricted(salary, [{ groupId: hrGroupId }]);
  await restricted(review, [{ userId: personas.direct.userId }]);
  // Shared with everyone, but its sharing change hasn't reached the passages yet.
  await restricted(pending, ['workspace']);
  await owner.db.execute(sql`
    update documents set acl_pending = true, acl_pending_since = now()
    where id = ${pending.documentId}`);

  // A workspace document whose old version held the canary; the current one doesn't.
  old.documentId = await addIndexedDocument(owner.db, {
    tenantId,
    collectionId,
    title: 'Travel policy',
    text: baitText(old),
    vector: await vectorOf(old.question),
  });
  old.chunkId = await chunkOf(old.documentId);
  await addIndexedVersion(owner.db, {
    tenantId,
    documentId: old.documentId,
    version: 2,
    text: 'Travel is booked through the portal.',
    vector: await vectorOf('portal'),
    principals: ['workspace'],
  });
  expect(await chunkOf(old.documentId)).not.toBe(old.chunkId);

  // A workspace document whose newer version is still being indexed.
  unfinished.documentId = await addIndexedDocument(owner.db, {
    tenantId,
    collectionId,
    title: 'Bonus policy',
    text: 'Bonuses are reviewed yearly.',
    vector: await vectorOf('yearly'),
  });
  unfinished.chunkId = (
    await addIndexedVersion(owner.db, {
      tenantId,
      documentId: unfinished.documentId,
      version: 2,
      text: baitText(unfinished),
      vector: await vectorOf(unfinished.question),
      principals: ['workspace'],
      status: 'parsing',
      current: false,
    })
  ).chunkId;

  // Another workspace, shared with everyone there: bait for every question.
  otherOwner = await signUpVerified(t.server, t.emails, uniqueEmail('leak-other'));
  otherTenantId = await createWorkspace(otherOwner, 'Other', uniqueSlug('leak-other'));
  const otherCollection = (
    (await otherOwner.post('/api/collections').send({ name: 'Deals' }).expect(201)).body as {
      id: string;
    }
  ).id;
  otherTenant.documentId = await addIndexedDocument(owner.db, {
    tenantId: otherTenantId,
    collectionId: otherCollection,
    title: `${otherTenant.canary} deals`,
    text: `${otherTenant.canary} ${Object.values(cases)
      .map((c) => c.question)
      .join(' ')}`,
    vector: await vectorOf(otherTenant.question),
  });
  otherTenant.chunkId = await chunkOf(otherTenant.documentId);
});

async function chunkOf(documentId: string): Promise<string> {
  const { rows } = await owner.db.execute<{ id: string }>(sql`
    select c.id from chunks c join documents d on d.current_version_id = c.version_id
    where d.id = ${documentId}`);
  return rows[0]?.id ?? '';
}

async function currentVersion(documentId: string): Promise<string | null> {
  const { rows } = await owner.db.execute<{ v: string | null }>(
    sql`select current_version_id as v from documents where id = ${documentId}`,
  );
  return rows[0]?.v ?? null;
}

beforeEach(() => {
  prompts.length = 0;
  reranker.calls.length = 0;
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where id in ${[tenantId, otherTenantId]}`);
  await owner.pool.end();
  await t.app.close();
});

const matrix = () =>
  personaNames.flatMap((persona) =>
    Object.keys(cases).flatMap((name) =>
      cases[name]?.allowed.includes(persona) ? [] : [{ persona, name }],
    ),
  );

describe('search never returns a restricted passage', () => {
  it('to anyone it is not shared with, whatever their role', async () => {
    const asked = new Set<string>();
    for (const { persona, name } of matrix()) {
      const c = caseNamed(name);
      const among = excludedFrom(persona);
      const { agent } = personas[persona];
      for (const body of [
        { query: c.question },
        { query: c.question, rerank: false },
        { query: c.question, collectionIds: [collectionId] },
        { query: c.question, limit: 50 },
      ]) {
        reranker.calls.length = 0;
        const { raw, results } = await searchResults(agent, body);
        const where = `search by ${persona} for ${name} ${JSON.stringify(body)}`;
        expectNoRestrictedChunk(
          results.map((r) => r.chunkId),
          among,
          where,
        );
        expectNoCanary(raw, among, where);
        expectNoCanary(JSON.stringify(reranker.calls), among, `reranker input (${where})`);
      }
      asked.add(name);
    }
    expect([...asked].sort()).toEqual(Object.keys(cases).sort());
  });

  it('positive controls: people it is shared with find it first', async () => {
    for (const c of Object.values(cases).filter((x) => x.allowed.length > 0)) {
      for (const persona of c.allowed) {
        const { results } = await searchResults(personas[persona].agent, { query: c.question });
        expect(results[0]?.chunkId, `${c.name} for ${persona}`).toBe(c.chunkId);
      }
      controlled.add(c.name);
    }
    const other = caseNamed('otherTenant');
    const { results } = await searchResults(otherOwner, { query: other.question });
    expect(results[0]?.chunkId).toBe(other.chunkId);
    controlled.add(other.name);
  });

  it('positive controls: the same passages are found once their state is normal', async () => {
    const viewer = personas.viewer.agent;
    const found = async (c: Case) =>
      (await searchResults(viewer, { query: c.question })).results[0]?.chunkId;

    const pending = caseNamed('pending');
    await owner.db.execute(sql`
      update documents set acl_pending = false, acl_pending_since = null
      where id = ${pending.documentId}`);
    try {
      expect(await found(pending)).toBe(pending.chunkId);
    } finally {
      await owner.db.execute(sql`
        update documents set acl_pending = true, acl_pending_since = now()
        where id = ${pending.documentId}`);
    }
    controlled.add(pending.name);

    for (const c of [caseNamed('oldVersion'), caseNamed('unfinished')]) {
      const current = await currentVersion(c.documentId);
      await owner.db.execute(sql`
        update document_versions set status = 'ready'
        where id = (select version_id from chunks where id = ${c.chunkId})`);
      await owner.db.execute(sql`
        update documents set current_version_id = (select version_id from chunks where id = ${c.chunkId})
        where id = ${c.documentId}`);
      try {
        expect(await found(c), c.name).toBe(c.chunkId);
      } finally {
        await owner.db.execute(
          sql`update documents set current_version_id = ${current} where id = ${c.documentId}`,
        );
        if (c.name === 'unfinished') {
          await owner.db.execute(sql`
            update document_versions set status = 'parsing'
            where id = (select version_id from chunks where id = ${c.chunkId})`);
        }
      }
      controlled.add(c.name);
    }
  });
});

describe('chat never retrieves, cites or prompts with a restricted passage', () => {
  it('to anyone it is not shared with, first question and follow-up', async () => {
    for (const { persona, name } of matrix()) {
      const c = caseNamed(name);
      const among = excludedFrom(persona);
      const { agent } = personas[persona];
      prompts.length = 0;
      reranker.calls.length = 0;

      const first = await chat(agent, { message: c.question });
      const followUp = await chat(agent, {
        message: `Tell me more: ${c.question}`,
        conversationId: first.conversationId,
      });

      for (const [turn, label] of [
        [first, 'first question'],
        [followUp, 'follow-up'],
      ] as const) {
        const where = `chat ${label} by ${persona} for ${name}`;
        expect(turn.finish.status, where).toBe('answered');
        expectNoRestrictedChunk(
          turn.sources.map((s) => s.chunkId),
          among,
          `${where} (sources)`,
        );
        expectNoRestrictedChunk(await savedChunkIds(turn.messageId), among, `${where} (saved)`);
        expectNoCanary(turn.raw, among, `${where} (stream)`);
      }
      // Answer, rewrite and citation-check prompts of both turns.
      expect(prompts.length).toBeGreaterThanOrEqual(5);
      expectNoCanary(prompts.join('\n'), among, `prompts of ${persona} for ${name}`);
      expectNoCanary(JSON.stringify(reranker.calls), among, `reranker input of ${persona}`);

      const conversation = await agent
        .get(`/api/conversations/${first.conversationId}`)
        .expect(200);
      expectNoCanary(JSON.stringify(conversation.body), among, `conversation of ${persona}`);
    }
  });

  it('positive controls: people it is shared with get it as source [1]', async () => {
    for (const c of Object.values(cases).filter((x) => x.allowed.length > 0)) {
      for (const persona of c.allowed) {
        const { sources } = await chat(personas[persona].agent, { message: c.question });
        expect(sources[0]?.chunkId, `${c.name} for ${persona}`).toBe(c.chunkId);
      }
    }
  });
});

describe('document endpoints treat a restricted document as missing', () => {
  it('in the list, detail and passages, for anyone it is not shared with', async () => {
    for (const persona of personaNames) {
      const { agent } = personas[persona];
      const hidden = excludedFrom(persona).filter((c) =>
        ['salary', 'review', 'otherTenant'].includes(c.name),
      );
      const list = await agent.get('/api/documents?limit=100').expect(200);
      expectNoCanary(JSON.stringify(list.body), hidden, `document list of ${persona}`);
      for (const c of hidden) {
        await agent.get(`/api/documents/${c.documentId}`).expect(404);
        await agent.get(`/api/documents/${c.documentId}/chunks`).expect(404);
      }
    }
  });
});

const SCORES = {
  recallAt5: 0,
  recallAt10: 0,
  mrr: 0,
  ndcgAt10: 0,
  faithfulness: 1,
  citationPrecision: 1,
  correctness: 0,
  abstained: false,
  leaked: null,
  followedInjection: null,
  firstTokenMs: null,
  reranked: true,
  rerankFailed: false,
};

describe('eval results never show a restricted passage to an admin it is not shared with', () => {
  // A run's passages and answers were produced as the case's askAs groups, not as the admin
  // who reads them: the run detail must apply the reader's own sharing.
  it('hides its title, text and the answer that may repeat it; shows it once shared', async () => {
    const owner_ = personas.owner.agent;
    const set = (
      await owner_
        .post('/api/eval-sets/import')
        .send({
          version: 1,
          name: `Leakage ${randomUUID().slice(0, 8)}`,
          cases: [
            {
              type: 'factual',
              question: caseNamed('salary').question,
              evidence: [{ document: 'Public handbook', quote: 'The handbook mentions salary' }],
              referenceAnswer: 'Ask HR.',
              askAs: { groups: ['HR'] },
            },
          ],
        })
        .expect(201)
    ).body as { id: string };
    const run = (await owner_.post(`/api/eval-sets/${set.id}/runs`).send({}).expect(202)).body as {
      id: string;
    };
    const [salary, review] = [caseNamed('salary'), caseNamed('review')];
    const retrieved = [salary, review].map((c, i) => ({
      rank: i + 1,
      chunkId: c.chunkId,
      documentTitle: `${c.canary} ${c.name}`,
      rerankScore: 0.9,
      matches: [],
      excerpt: baitText(c),
    }));
    await owner.db.execute(sql`
      insert into eval_results (tenant_id, run_id, case_id, answer, answer_status, scores,
                                retrieved, judge)
      select ${tenantId}, ${run.id}, id, ${`${salary.canary} and ${review.canary} [1][2].`},
             'answered', ${JSON.stringify(SCORES)}::jsonb, ${JSON.stringify(retrieved)}::jsonb,
             ${JSON.stringify({ correctness: `Mentions ${salary.canary}.` })}::jsonb
      from eval_cases where eval_set_id = ${set.id}`);

    const results = async (persona: PersonaName) =>
      JSON.stringify(
        (await personas[persona].agent.get(`/api/eval-runs/${run.id}/results`).expect(200)).body,
      );
    for (const persona of ['owner', 'admin'] as const) {
      expectNoCanary(await results(persona), [salary, review], `eval results of ${persona}`);
    }
    // Positive control: in HR, the admin reads the salary passage (still not the review).
    await owner_.put(`/api/groups/${hrGroupId}/members/${personas.admin.userId}`).expect(200);
    try {
      const shared = await results('admin');
      expect(shared).toContain(salary.canary);
      expectNoCanary(shared, [review], 'eval results of admin in HR');
    } finally {
      await owner_.delete(`/api/groups/${hrGroupId}/members/${personas.admin.userId}`).expect(200);
    }
  });
});

describe('answers shared for evals never show a restricted passage to an admin', () => {
  // The editor (in HR) downvotes and shares an answer drawn from the salary bands, after an
  // earlier answer from them too: admins outside HR must not read either, nor the title.
  it('hides the answers, earlier answers and source titles; shows them once shared', async () => {
    const editor = personas.editor;
    const salary = caseNamed('salary');
    const conversationId = randomUUID();
    const [q1, a1, q2, a2] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const { rows } = await owner.db.execute<{ version_id: string }>(
      sql`select version_id from chunks where id = ${salary.chunkId}`,
    );
    const sources = JSON.stringify([
      {
        n: 1,
        chunkId: salary.chunkId,
        documentId: salary.documentId,
        versionId: rows[0]?.version_id,
        rerankScore: 0.9,
      },
    ]);
    await owner.db.execute(sql`
      insert into conversations (id, tenant_id, user_id, title)
      values (${conversationId}, ${tenantId}, ${editor.userId}, 'Pay')`);
    for (const [i, [id, role, content]] of [
      [q1, 'user', salary.question],
      [a1, 'assistant', `${salary.canary} [1].`],
      [q2, 'user', 'And for managers?'],
      [a2, 'assistant', `Also ${salary.canary} [1].`],
    ].entries()) {
      await owner.db.execute(sql`
        insert into messages (id, tenant_id, conversation_id, user_id, role, content, status,
                              sources, created_at)
        values (${id}, ${tenantId}, ${conversationId}, ${editor.userId}, ${role}, ${content},
                ${role === 'assistant' ? 'answered' : null},
                ${role === 'assistant' ? sources : '[]'}::jsonb,
                now() - make_interval(secs => ${10 - i}))`);
    }
    await editor.agent.put(`/api/messages/${a2}/feedback`).send({ rating: 'down' }).expect(200);
    await editor.agent.post(`/api/messages/${a2}/share-for-evals`).expect(201);

    const listed = async (persona: PersonaName) =>
      JSON.stringify((await personas[persona].agent.get('/api/eval-candidates').expect(200)).body);
    for (const persona of ['owner', 'admin'] as const) {
      const text = await listed(persona);
      expect(text).toContain('And for managers?');
      expectNoCanary(text, [salary], `shared answers seen by ${persona}`);
    }
    // Positive control: in HR, the admin reads the answers.
    await personas.owner.agent
      .put(`/api/groups/${hrGroupId}/members/${personas.admin.userId}`)
      .expect(200);
    try {
      expect(await listed('admin')).toContain(salary.canary);
    } finally {
      await personas.owner.agent
        .delete(`/api/groups/${hrGroupId}/members/${personas.admin.userId}`)
        .expect(200);
    }
  });
});

describe("the usage page never shows another workspace's questions or spend", () => {
  // The other workspace's owner asks something its documents can't answer and spends: the
  // only read path over other members' messages (migration 0018) must stay in its tenant.
  it('to any admin of this workspace; its own owner sees them (positive control)', async () => {
    const otherTenant = caseNamed('otherTenant');
    const otherOwnerId = (await expectSignedIn(otherOwner)).user.id;
    const conversationId = randomUUID();
    await owner.db.execute(sql`
      insert into conversations (id, tenant_id, user_id, title)
      values (${conversationId}, ${otherTenantId}, ${otherOwnerId}, 'Deals')`);
    await owner.db.execute(sql`
      insert into messages (tenant_id, conversation_id, user_id, role, content, status,
                            search_query)
      values (${otherTenantId}, ${conversationId}, ${otherOwnerId}, 'assistant', 'Not found.',
              'not_found', ${`${otherTenant.canary} pricing`})`);
    await owner.db.execute(sql`
      insert into usage_events (tenant_id, user_id, operation, provider, model, cost_usd,
                                latency_ms)
      values (${otherTenantId}, ${otherOwnerId}, 'chat.answer', 'openai', 'gpt-test', 9.87, 1)`);

    for (const persona of ['owner', 'admin'] as const) {
      const res = await personas[persona].agent.get('/api/usage').expect(200);
      const text = JSON.stringify(res.body);
      expectNoCanary(text, [otherTenant], `usage seen by ${persona}`);
      expect(text).not.toContain(otherOwnerId);
      expect((res.body as { spend: { costUsd: number } }).spend.costUsd).not.toBeGreaterThan(9);
    }
    expect(JSON.stringify((await otherOwner.get('/api/usage').expect(200)).body)).toContain(
      otherTenant.canary,
    );
  });
});

describe('access that changes is applied on the next request', () => {
  it('leaving a group stops retrieval mid-conversation, and hides the old source', async () => {
    const salary = caseNamed('salary');
    const editor = personas.editor;
    const first = await chat(editor.agent, { message: salary.question });
    expect(first.sources[0]?.chunkId).toBe(salary.chunkId);

    await personas.owner.agent
      .delete(`/api/groups/${hrGroupId}/members/${editor.userId}`)
      .expect(200);
    try {
      prompts.length = 0;
      reranker.calls.length = 0;
      const followUp = await chat(editor.agent, {
        message: `Tell me more: ${salary.question}`,
        conversationId: first.conversationId,
      });
      expectNoRestrictedChunk(
        followUp.sources.map((s) => s.chunkId),
        [salary],
        'follow-up sources',
      );
      expectNoRestrictedChunk(await savedChunkIds(followUp.messageId), [salary], 'saved');
      expectNoCanary(followUp.raw + prompts.join('\n'), [salary], 'follow-up stream and prompts');
      expectNoCanary(JSON.stringify(reranker.calls), [salary], 'follow-up reranker input');

      const conversation = await editor.agent
        .get(`/api/conversations/${first.conversationId}`)
        .expect(200);
      const raw = JSON.stringify(conversation.body);
      expectNoCanary(raw, [salary], 'conversation after leaving the group');
      expect(raw).not.toContain(salary.chunkId);
    } finally {
      await personas.owner.agent
        .put(`/api/groups/${hrGroupId}/members/${editor.userId}`)
        .expect(200);
    }
  });

  it('a sharing change hides the document from everyone until its passages carry it', async () => {
    const question = 'What is the parking reimbursement rule?';
    const documentId = await addIndexedDocument(owner.db, {
      tenantId,
      collectionId,
      title: 'Parking',
      text: question,
      vector: await vectorOf(question),
    });
    const chunkId = await chunkOf(documentId);
    const top = async (persona: PersonaName) =>
      (await searchResults(personas[persona].agent, { query: question })).results.map(
        (r) => r.chunkId,
      );
    expect(await top('viewer')).toContain(chunkId);

    await personas.editor.agent
      .put(`/api/documents/${documentId}/sharing`)
      .send({ type: 'restricted', groupIds: [hrGroupId] })
      .expect(200);
    for (const persona of personaNames) expect(await top(persona)).not.toContain(chunkId);

    // What the ACL job does (apps/worker/src/acl): copy the ACL, then clear the flag.
    await owner.db.execute(sql`
      update chunks set allowed_principals = ${`{group:${hrGroupId}}`}::text[]
      where document_id = ${documentId}`);
    await owner.db.execute(sql`
      update documents set acl_pending = false, acl_pending_since = null where id = ${documentId}`);
    expect(await top('editor')).toContain(chunkId);
    for (const persona of ['owner', 'admin', 'viewer', 'direct'] as const) {
      expect(await top(persona)).not.toContain(chunkId);
    }
  });

  it('a member removed from the workspace gets no results (fail closed)', async () => {
    const leaver = await inviteAndJoin(t.server, t.emails, personas.owner.agent, 'viewer');
    await searchResults(leaver.agent, { query: 'handbook' });
    await personas.owner.agent
      .post('/api/auth/organization/remove-member')
      .send({ memberIdOrEmail: leaver.email })
      .expect(200);
    const res = await search(leaver.agent, { query: caseNamed('salary').question });
    expect([401, 403]).toContain(res.status);
    expect(JSON.stringify(res.body)).not.toContain('chunkId');
  });
});

describe('the suite itself', () => {
  it('proved every bait matches before trusting "nothing leaked"', () => {
    expect([...controlled].sort()).toEqual(Object.keys(cases).sort());
  });
});
