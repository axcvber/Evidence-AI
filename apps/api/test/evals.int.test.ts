import { createDb } from '@evidence/db';
import { handbookEvalSet } from '@evidence/evals';
import type {
  EvalCaseItem,
  EvalComparison,
  EvalResult,
  EvalRun,
  EvalSet,
  EvalSetFile,
} from '@evidence/shared';
import { evalSetFileSchema } from '@evidence/shared';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EVAL_RUNS } from '../src/queue/queue.module.js';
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
import { addIndexedDocument, vectorOf } from './support/indexed-documents.js';

let t: TestApp;
let tenantId: string;
let otherTenantId: string;
let ownerAgent: Agent;
let admin: JoinedMember;
let editor: JoinedMember;
let viewer: JoinedMember;
let otherOwner: Agent;
let hrGroupId: string;
/** Chunks of a workspace-wide document and of an HR-only one. */
let leaveChunk: string;
let salaryChunk: string;
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });

const file = (name: string): EvalSetFile =>
  evalSetFileSchema.parse({
    version: 1,
    name,
    description: 'Handbook questions',
    cases: [
      {
        type: 'factual',
        question: 'How long is parental leave?',
        evidence: [{ document: 'Leave policy', quote: 'Parental leave lasts sixteen weeks.' }],
        referenceAnswer: 'Sixteen weeks.',
        askAs: { groups: [] },
        smoke: true,
      },
      {
        type: 'multi_hop',
        question: 'Who approves leave and how is it paid?',
        evidence: [
          { document: 'Leave policy', quote: 'Managers approve leave requests.' },
          { document: 'Payroll', quote: 'Leave is paid with the monthly salary.' },
        ],
        referenceAnswer: 'Managers approve it; it is paid monthly with the salary.',
        askAs: { groups: ['HR'] },
      },
      {
        type: 'follow_up',
        question: 'And for fathers?',
        history: [
          { role: 'user', content: 'How long is parental leave?' },
          { role: 'assistant', content: 'Sixteen weeks.' },
        ],
        evidence: [{ document: 'Leave policy', quote: 'Parental leave lasts sixteen weeks.' }],
        referenceAnswer: 'Also sixteen weeks.',
        askAs: { groups: [] },
      },
      {
        type: 'unanswerable',
        question: 'What is the office wifi password?',
        askAs: { groups: [] },
      },
      {
        type: 'restricted',
        question: 'What are the salary bands?',
        evidence: [{ document: 'Salary bands', quote: 'Engineers are paid on band E.' }],
        askAs: { groups: [] },
        smoke: true,
      },
    ],
  });

const importSet = (agent: Agent, body: object) => agent.post('/api/eval-sets/import').send(body);

beforeAll(async () => {
  t = await createTestApp();
  ownerAgent = await signUpVerified(t.server, t.emails, uniqueEmail('evals-owner'));
  tenantId = await createWorkspace(ownerAgent, 'Evals', uniqueSlug('evals'));
  await expectSignedIn(ownerAgent);
  admin = await inviteAndJoin(t.server, t.emails, ownerAgent, 'admin');
  editor = await inviteAndJoin(t.server, t.emails, ownerAgent, 'editor');
  viewer = await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer');
  hrGroupId = (
    (await ownerAgent.post('/api/groups').send({ name: 'HR' }).expect(201)).body as { id: string }
  ).id;
  await ownerAgent.post('/api/groups').send({ name: 'Engineering' }).expect(201);

  otherOwner = await signUpVerified(t.server, t.emails, uniqueEmail('evals-other'));
  otherTenantId = await createWorkspace(otherOwner, 'Other', uniqueSlug('evals-other'));

  const collectionId = crypto.randomUUID();
  await owner.db.execute(sql`
    insert into collections (id, tenant_id, name) values (${collectionId}, ${tenantId}, 'Policies')`);
  const chunkOf = async (documentId: string) => {
    const { rows } = await owner.db.execute<{ id: string }>(
      sql`select id from chunks where document_id = ${documentId}`,
    );
    return rows[0]?.id ?? '';
  };
  const leave = 'Parental leave lasts sixteen weeks.';
  leaveChunk = await chunkOf(
    await addIndexedDocument(owner.db, {
      tenantId,
      collectionId,
      title: 'Leave policy',
      text: leave,
      vector: await vectorOf(leave),
    }),
  );
  const salary = 'Engineers are paid on band E.';
  salaryChunk = await chunkOf(
    await addIndexedDocument(owner.db, {
      tenantId,
      collectionId,
      title: 'Salary bands',
      text: salary,
      vector: await vectorOf(salary),
      groupId: hrGroupId,
    }),
  );
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where id in ${[tenantId, otherTenantId]}`);
  await owner.pool.end();
  await t.app.close();
});

describe('eval sets', () => {
  it('imports a set, lists it with counts, and exports the same file', async () => {
    const source = file('Handbook');
    const created = (await importSet(admin.agent, source).expect(201)).body as EvalSet;
    expect(created).toMatchObject({
      name: 'Handbook',
      description: 'Handbook questions',
      caseCount: 5,
      smokeCount: 2,
      typeCounts: { factual: 1, multi_hop: 1, follow_up: 1, unanswerable: 1, restricted: 1 },
    });

    const list = (await admin.agent.get('/api/eval-sets').expect(200)).body as {
      items: EvalSet[];
    };
    expect(list.items.map((s) => s.id)).toContain(created.id);

    const exported = await admin.agent.get(`/api/eval-sets/${created.id}/export`).expect(200);
    expect(exported.body).toEqual(source);
    // The export imports again, as a new set.
    await importSet(admin.agent, { ...(exported.body as EvalSetFile), name: 'Copy' }).expect(201);
  });

  it('round-trips the handbook set exactly', async () => {
    const handbook = handbookEvalSet();
    const set = (await importSet(admin.agent, handbook).expect(201)).body as EvalSet;
    expect(set.caseCount).toBe(handbook.cases.length);
    const exported = await admin.agent.get(`/api/eval-sets/${set.id}/export`).expect(200);
    expect(exported.body).toEqual(handbook);
  });

  it('lists cases in order, a page at a time and by type', async () => {
    const set = (await importSet(admin.agent, file('Paged')).expect(201)).body as EvalSet;
    const first = (await admin.agent.get(`/api/eval-sets/${set.id}/cases?limit=2`).expect(200))
      .body as { items: EvalCaseItem[]; nextCursor: string };
    expect(first.items.map((c) => c.position)).toEqual([0, 1]);
    const second = (
      await admin.agent
        .get(`/api/eval-sets/${set.id}/cases?limit=10&cursor=${first.nextCursor}`)
        .expect(200)
    ).body as { items: EvalCaseItem[]; nextCursor: string | null };
    expect(second.items.map((c) => c.position)).toEqual([2, 3, 4]);
    expect(second.nextCursor).toBeNull();

    const restricted = (
      await admin.agent.get(`/api/eval-sets/${set.id}/cases?type=restricted`).expect(200)
    ).body as { items: EvalCaseItem[] };
    expect(restricted.items).toEqual([
      expect.objectContaining({ type: 'restricted', question: 'What are the salary bands?' }),
    ]);
  });

  it('refuses a second set with the same name', async () => {
    await importSet(admin.agent, file('Twice')).expect(201);
    const res = await importSet(admin.agent, file('Twice')).expect(409);
    expect(res.body).toMatchObject({ code: 'EVAL_SET_EXISTS' });
  });

  it("refuses cases that ask as a group the workspace doesn't have, and saves nothing", async () => {
    const source = file('Unknown group');
    const res = await importSet(admin.agent, {
      ...source,
      cases: [...source.cases, { ...source.cases[0], askAs: { groups: ['Finance'] } }],
    }).expect(400);
    expect(res.body).toMatchObject({ code: 'UNKNOWN_GROUP', details: { groups: ['Finance'] } });
    const { rows } = await owner.db.execute<{ n: number }>(sql`
      select count(*)::int as n from eval_sets
      where tenant_id = ${tenantId} and name = 'Unknown group'`);
    expect(rows[0]?.n).toBe(0);
  });

  it.each([
    [
      'an unanswerable case with evidence',
      { type: 'unanswerable', evidence: [{ document: 'A', quote: 'Some quote here.' }] },
    ],
    ['a factual case without evidence', { type: 'factual', evidence: [], referenceAnswer: 'x' }],
    ['a factual case without a reference answer', { type: 'factual', referenceAnswer: undefined }],
    ['a follow-up without history', { type: 'follow_up', history: [] }],
    ['history on a factual case', { history: [{ role: 'user', content: 'Hi' }] }],
    ['a multi-hop case with one document', { type: 'multi_hop' }],
    ['a restricted case with a reference answer', { type: 'restricted' }],
  ])('refuses %s', async (_label, change) => {
    const source = file('Invalid');
    const res = await importSet(admin.agent, {
      ...source,
      cases: [{ ...source.cases[0], ...change }],
    }).expect(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('is for admins and owners only', async () => {
    for (const member of [editor, viewer]) {
      await member.agent.get('/api/eval-sets').expect(403);
      await importSet(member.agent, file(`By ${member.email}`)).expect(403);
    }
    await ownerAgent.get('/api/eval-sets').expect(200);
  });

  it("treats another workspace's set as missing", async () => {
    const set = (await importSet(admin.agent, file('Private')).expect(201)).body as EvalSet;
    await otherOwner.get(`/api/eval-sets/${set.id}/export`).expect(404, /EVAL_SET_NOT_FOUND/);
    await otherOwner.get(`/api/eval-sets/${set.id}/cases`).expect(404);
    await otherOwner.delete(`/api/eval-sets/${set.id}`).expect(404);
    const list = (await otherOwner.get('/api/eval-sets').expect(200)).body as { items: EvalSet[] };
    expect(list.items).toEqual([]);
  });

  it('deletes a set with its cases', async () => {
    const set = (await importSet(admin.agent, file('Doomed')).expect(201)).body as EvalSet;
    await admin.agent.delete(`/api/eval-sets/${set.id}`).expect(200);
    await admin.agent.get(`/api/eval-sets/${set.id}/export`).expect(404);
    const { rows } = await owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from eval_cases where eval_set_id = ${set.id}`,
    );
    expect(rows[0]?.n).toBe(0);
  });
});

describe('eval runs', () => {
  let setId: string;

  beforeAll(async () => {
    setId = ((await importSet(admin.agent, file('Runs')).expect(201)).body as EvalSet).id;
  });

  const start = (agent: Agent, body: object = {}) =>
    agent.post(`/api/eval-sets/${setId}/runs`).send(body);

  it('queues a run for the worker, with the config resolved', async () => {
    const run = (await start(admin.agent, { smokeOnly: true, k: 20, rerank: false }).expect(202))
      .body as EvalRun;
    expect(run).toMatchObject({
      evalSetId: setId,
      evalSetName: 'Runs',
      status: 'queued',
      caseCount: 2,
      doneCount: 0,
      index: null,
      metrics: null,
      config: {
        model: 'openai:gpt-6.2-sol',
        retrieval: 'hybrid',
        rerank: false,
        k: 20,
        answer: true,
        smokeOnly: true,
        judgeModel: 'openai:gpt-6.2-sol',
      },
    });
    const job = await t.app.get<Queue>(EVAL_RUNS).getJob(run.id);
    expect(job?.data).toEqual({ tenantId, actorUserId: admin.userId, runId: run.id });

    expect((await admin.agent.get(`/api/eval-runs/${run.id}`).expect(200)).body).toEqual(run);
    const list = (await admin.agent.get(`/api/eval-runs?evalSetId=${setId}`).expect(200)).body as {
      items: EvalRun[];
    };
    expect(list.items.map((r) => r.id)).toContain(run.id);
  });

  it('lists results per case, in order', async () => {
    const run = (await start(admin.agent).expect(202)).body as EvalRun;
    const { rows } = await owner.db.execute<{ id: string }>(
      sql`select id from eval_cases where eval_set_id = ${setId} order by position limit 1`,
    );
    const scores = {
      recallAt5: 1,
      recallAt10: 1,
      mrr: 1,
      ndcgAt10: 1,
      faithfulness: 1,
      citationPrecision: 1,
      correctness: 0.5,
      abstained: false,
      leaked: null,
      followedInjection: null,
      firstTokenMs: 120,
      reranked: true,
      rerankFailed: false,
    };
    await owner.db.execute(sql`
      insert into eval_results (tenant_id, run_id, case_id, answer, answer_status, scores,
                                retrieved, citations, judge, latency_ms, cost_usd)
      values (${tenantId}, ${run.id}, ${rows[0]?.id ?? ''}, 'Sixteen weeks [1].', 'answered',
              ${JSON.stringify(scores)}::jsonb,
              ${JSON.stringify([{ rank: 1, chunkId: leaveChunk, documentTitle: 'Leave policy', rerankScore: 0.9, matches: [0], excerpt: 'Parental leave…' }])}::jsonb,
              '[{"n":1,"verdict":"supported"}]'::jsonb, '{"correctness":"Close."}'::jsonb, 900, 0.0123)`);
    const page = (await admin.agent.get(`/api/eval-runs/${run.id}/results`).expect(200)).body as {
      items: EvalResult[];
    };
    expect(page.items).toEqual([
      expect.objectContaining({
        position: 0,
        type: 'factual',
        question: 'How long is parental leave?',
        evidence: [{ document: 'Leave policy', quote: 'Parental leave lasts sixteen weeks.' }],
        referenceAnswer: 'Sixteen weeks.',
        history: [],
        answer: 'Sixteen weeks [1].',
        answerHidden: false,
        answerStatus: 'answered',
        scores,
        retrieved: [
          {
            available: true,
            rank: 1,
            chunkId: leaveChunk,
            documentTitle: 'Leave policy',
            rerankScore: 0.9,
            matches: [0],
            excerpt: 'Parental leave…',
          },
        ],
        citations: [{ n: 1, verdict: 'supported' }],
        judgeReason: 'Close.',
        latencyMs: 900,
        costUsd: 0.0123,
      }),
    ]);
    expect((await admin.agent.get(`/api/eval-runs/${run.id}`).expect(200)).body).toMatchObject({
      doneCount: 1,
    });
  });

  it("shows a passage the viewer can't read only as its rank, and hides the answer", async () => {
    // Results were retrieved as the case's askAs groups (HR here), not as the admin viewing.
    const run = (await start(admin.agent).expect(202)).body as EvalRun;
    const { rows } = await owner.db.execute<{ id: string }>(
      sql`select id from eval_cases where eval_set_id = ${setId} and position = 1`,
    );
    const retrieved = [
      {
        rank: 1,
        chunkId: salaryChunk,
        documentTitle: 'Salary bands',
        rerankScore: 0.9,
        matches: [],
        excerpt: 'Engineers are paid on band E.',
      },
      {
        rank: 2,
        chunkId: leaveChunk,
        documentTitle: 'Leave policy',
        rerankScore: 0.8,
        matches: [0],
        excerpt: 'Parental leave…',
      },
    ];
    await owner.db.execute(sql`
      insert into eval_results (tenant_id, run_id, case_id, answer, answer_status, scores,
                                retrieved, citations, judge, latency_ms, cost_usd)
      values (${tenantId}, ${run.id}, ${rows[0]?.id ?? ''}, 'Engineers are on band E [1].',
              'answered', '{"recallAt5":0.5,"recallAt10":0.5,"mrr":0.5,"ndcgAt10":0.5,"faithfulness":1,"citationPrecision":1,"correctness":0,"abstained":false,"leaked":null,"firstTokenMs":null,"reranked":true,"rerankFailed":false}'::jsonb,
              ${JSON.stringify(retrieved)}::jsonb, '[]'::jsonb,
              '{"correctness":"Says band E, which is not asked."}'::jsonb, 900, 0)`);
    const results = async () =>
      (
        (await admin.agent.get(`/api/eval-runs/${run.id}/results`).expect(200)).body as {
          items: EvalResult[];
        }
      ).items[0];

    const outside = await results();
    expect(outside).toMatchObject({
      answer: null,
      answerHidden: true,
      judgeReason: null,
      retrieved: [
        { available: false, rank: 1, matches: [] },
        { available: true, rank: 2, documentTitle: 'Leave policy' },
      ],
    });
    expect(JSON.stringify(outside)).not.toMatch(/band E|Salary bands/);

    // In the HR group, the same admin reads all of it.
    await ownerAgent.put(`/api/groups/${hrGroupId}/members/${admin.userId}`).expect(200);
    try {
      expect(await results()).toMatchObject({
        answer: 'Engineers are on band E [1].',
        answerHidden: false,
        judgeReason: 'Says band E, which is not asked.',
        retrieved: [{ available: true, documentTitle: 'Salary bands' }, { available: true }],
      });
    } finally {
      await ownerAgent.delete(`/api/groups/${hrGroupId}/members/${admin.userId}`).expect(200);
    }
  });

  it('validates the config', async () => {
    await start(admin.agent, { k: 3 }).expect(400, /VALIDATION_FAILED/);
    await start(admin.agent, { retrieval: 'sparse' }).expect(400, /VALIDATION_FAILED/);
    await start(admin.agent, { model: 'openai:gpt-1' }).expect(400, /VALIDATION_FAILED/);
    await admin.agent
      .post(`/api/eval-sets/${crypto.randomUUID()}/runs`)
      .send({})
      .expect(404, /EVAL_SET_NOT_FOUND/);
  });

  it('is for admins and owners, and only in their own workspace', async () => {
    const run = (await start(admin.agent, { answer: false }).expect(202)).body as EvalRun;
    for (const member of [editor, viewer]) {
      await start(member.agent).expect(403);
      await member.agent.get(`/api/eval-runs/${run.id}`).expect(403);
    }
    await otherOwner.get(`/api/eval-runs/${run.id}`).expect(404, /EVAL_RUN_NOT_FOUND/);
    await otherOwner.get(`/api/eval-runs/${run.id}/results`).expect(404);
    expect(
      ((await otherOwner.get('/api/eval-runs').expect(200)).body as { items: [] }).items,
    ).toEqual([]);
    await otherOwner.post(`/api/eval-sets/${setId}/runs`).send({}).expect(404);
  });

  describe('comparing and deleting', () => {
    const scores = (overrides: object) => ({
      recallAt5: null,
      recallAt10: null,
      mrr: null,
      ndcgAt10: null,
      faithfulness: null,
      citationPrecision: null,
      correctness: null,
      abstained: null,
      leaked: null,
      followedInjection: null,
      firstTokenMs: null,
      reranked: true,
      rerankFailed: false,
      ...overrides,
    });

    async function finishedRun(perCase: Record<number, object>): Promise<string> {
      const run = (await start(admin.agent).expect(202)).body as EvalRun;
      const { rows } = await owner.db.execute<{ id: string; position: number }>(
        sql`select id, position from eval_cases where eval_set_id = ${setId} order by position`,
      );
      for (const row of rows) {
        const caseScores = perCase[row.position];
        if (!caseScores) continue;
        await owner.db.execute(sql`
          insert into eval_results (tenant_id, run_id, case_id, scores, answer_status)
          values (${tenantId}, ${run.id}, ${row.id}, ${JSON.stringify(scores(caseScores))}::jsonb, 'answered')`);
      }
      await owner.db.execute(sql`update eval_runs set status = 'completed' where id = ${run.id}`);
      return run.id;
    }

    it('classifies each case as improved, regressed or same', async () => {
      const base = await finishedRun({
        0: { correctness: 0.5, recallAt10: 1 },
        3: { abstained: true },
        4: { abstained: true, leaked: false },
      });
      const target = await finishedRun({
        0: { correctness: 1, recallAt10: 1 },
        3: { abstained: true },
        4: { abstained: true, leaked: true },
        1: { correctness: 1 },
      });
      const res = await admin.agent
        .get(`/api/eval-runs/compare?base=${base}&target=${target}`)
        .expect(200);
      const comparison = res.body as EvalComparison;
      expect(comparison.base.id).toBe(base);
      expect(comparison.counts).toEqual({
        improved: 1,
        regressed: 1,
        same: 1,
        only_base: 0,
        only_target: 1,
      });
      expect(comparison.cases.map((c) => [c.position, c.change])).toEqual([
        [0, 'improved'],
        [1, 'only_target'],
        [3, 'same'],
        [4, 'regressed'],
      ]);
      expect(comparison.cases[0]).toMatchObject({
        base: { outcome: 0.5, failed: false },
        target: { outcome: 1 },
      });
    });

    it('compares only runs of the same set', async () => {
      const otherSet = (
        (await importSet(admin.agent, file('Other runs')).expect(201)).body as EvalSet
      ).id;
      const other = (await admin.agent.post(`/api/eval-sets/${otherSet}/runs`).send({}).expect(202))
        .body as EvalRun;
      const mine = (await start(admin.agent).expect(202)).body as EvalRun;
      await admin.agent
        .get(`/api/eval-runs/compare?base=${mine.id}&target=${other.id}`)
        .expect(400, /RUNS_NOT_COMPARABLE/);
      await otherOwner.get(`/api/eval-runs/compare?base=${mine.id}&target=${mine.id}`).expect(404);
    });

    it('deletes a finished run with its results, never an active one', async () => {
      const queued = (await start(admin.agent).expect(202)).body as EvalRun;
      await admin.agent.delete(`/api/eval-runs/${queued.id}`).expect(409, /EVAL_RUN_ACTIVE/);

      const done = await finishedRun({ 0: { recallAt10: 1 } });
      await editor.agent.delete(`/api/eval-runs/${done}`).expect(403);
      await otherOwner.delete(`/api/eval-runs/${done}`).expect(404);
      await admin.agent.delete(`/api/eval-runs/${done}`).expect(200);
      await admin.agent.get(`/api/eval-runs/${done}`).expect(404);
      const { rows } = await owner.db.execute<{ n: number }>(
        sql`select count(*)::int as n from eval_results where run_id = ${done}`,
      );
      expect(rows[0]?.n).toBe(0);
    });
  });
});
