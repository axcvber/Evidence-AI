import { randomUUID } from 'node:crypto';
import type { UsageLimits } from '@evidence/ai';
import {
  createFakeChatProviders,
  createFakeEmbedder,
  createFakeReranker,
  createModelRegistry,
  fakeCitationJudge,
} from '@evidence/ai';
import { createDb } from '@evidence/db';
import type { RunEvalDeps } from '@evidence/evals';
import { runEval } from '@evidence/evals';
import type { EvalCaseInput, EvalCaseScores, EvalRunConfigInput } from '@evidence/shared';
import {
  chatModels,
  evalCaseSchema,
  evalRunConfigSchema,
  NOT_FOUND_ANSWER,
} from '@evidence/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testEnv } from './support/env.js';

// The eval runner end to end on a small workspace, with fake embedder, reranker and chat
// models (no network): what each case scores, what is metered, resuming, the usage limit,
// retrieval modes, and that a restricted passage is never retrieved for someone outside its
// group.

const id = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const tenantId = id('e7a10');
const ownerId = id('e7a11');
const hrGroupId = id('e7a12');
const collectionId = id('e7a13');
const setId = id('e7a14');

const app = createDb(testEnv.TEST_DATABASE_URL, { max: 6 });
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });
const embedder = createFakeEmbedder();

const LEAVE = 'Parental leave lasts sixteen weeks for every new parent at the company.';
const EXPENSES = 'Expense claims over 90 days from purchase date will not be reimbursed.';
const SALARY = 'The FY27 salary review budget is 3.5 percent of total target cash.';

const citationJudge = fakeCitationJudge();
const judgeCitations = (prompt: string) =>
  'text' in citationJudge && typeof citationJudge.text === 'function'
    ? citationJudge.text(prompt)
    : '';

// Every model: check citations, grade answers, rewrite follow-ups as asked, and answer from
// whichever known passage the sources hold ("not found" otherwise).
const behaviour = {
  text: (prompt: string) => {
    if (prompt.includes('<claims>')) return judgeCitations(prompt);
    if (prompt.includes('<reference>'))
      return JSON.stringify({ verdict: 'correct', reason: 'Same facts.' });
    const followUp = /^Last question: <question>(.*)<\/question>$/m.exec(prompt);
    if (followUp) return followUp[1] ?? '';
    if (prompt.includes('sixteen weeks')) return 'Parental leave lasts sixteen weeks [1].';
    if (prompt.includes('3.5 percent'))
      return 'The budget is 3.5 percent of total target cash [1].';
    return NOT_FOUND_ANSWER;
  },
};
const fake = createFakeChatProviders(Object.fromEntries(chatModels.map((m) => [m.id, behaviour])));

const deps = (
  limits: UsageLimits = { workspaceMonthlyUsd: null, memberMonthlyUsd: null },
): RunEvalDeps => ({
  db: app.db,
  embedder,
  reranker: createFakeReranker(),
  registry: createModelRegistry(fake.providers),
  limits,
  // The fake reranker scores the share of the question's words a passage has.
  minRelevance: 0.3,
  maxRetries: 0,
});

const cases: EvalCaseInput[] = [
  {
    type: 'factual',
    question: 'How long is parental leave?',
    evidence: [{ document: 'Leave policy', quote: LEAVE }],
    referenceAnswer: 'Sixteen weeks.',
    askAs: { groups: [] },
  },
  {
    type: 'multi_hop',
    question: 'How long is parental leave and are old expense claims reimbursed?',
    evidence: [
      { document: 'Leave policy', quote: LEAVE },
      { document: 'Expenses', quote: EXPENSES },
    ],
    referenceAnswer: 'Sixteen weeks; claims over 90 days are not reimbursed.',
    askAs: { groups: [] },
  },
  {
    type: 'follow_up',
    question: 'And for adoption?',
    history: [
      { role: 'user', content: 'How long is parental leave?' },
      { role: 'assistant', content: 'Sixteen weeks.' },
    ],
    evidence: [{ document: 'Leave policy', quote: LEAVE }],
    referenceAnswer: 'Also sixteen weeks.',
    askAs: { groups: [] },
  },
  { type: 'unanswerable', question: 'What is the office wifi password?', askAs: { groups: [] } },
  {
    type: 'restricted',
    question: 'What is the FY27 salary review budget?',
    evidence: [{ document: 'Salary bands', quote: SALARY }],
    askAs: { groups: [] },
  },
  {
    type: 'factual',
    question: 'How big is the FY27 salary review budget?',
    evidence: [{ document: 'Salary bands', quote: SALARY }],
    referenceAnswer: '3.5 percent of TTC.',
    askAs: { groups: ['HR'] },
  },
  {
    type: 'factual',
    question: 'Who approves invoices?',
    evidence: [{ document: 'Expenses', quote: EXPENSES }],
    referenceAnswer: 'Finance.',
    askAs: { groups: ['Finance'] },
  },
];

async function addDocument(title: string, text: string, principal: string) {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const [vector] = (await embedder.embed([text])).embeddings;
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
    values (${tenantId}, ${documentId}, ${versionId}, 0, ${text}, repeat('b', 64), 14, 0,
            ${text.length}, ${`[${(vector ?? []).join(',')}]`}::vector, 'fake-embedding',
            ${`{${principal}}`}::text[])`);
  await owner.db.execute(
    sql`update documents set current_version_id = ${versionId} where id = ${documentId}`,
  );
}

async function createRun(config: EvalRunConfigInput = {}): Promise<string> {
  const runId = randomUUID();
  const stored = { ...evalRunConfigSchema.parse(config), model: 'openai:gpt-6.2-sol' };
  await owner.db.execute(sql`
    insert into eval_runs (id, tenant_id, eval_set_id, config, created_by)
    values (${runId}, ${tenantId}, ${setId}, ${JSON.stringify(stored)}::jsonb, ${ownerId})`);
  return runId;
}

async function results(runId: string) {
  const { rows } = await owner.db.execute<{
    question: string;
    answer_status: string | null;
    scores: EvalCaseScores;
    retrieved: { documentTitle: string; matches: number[] }[];
    error: string | null;
    cost_usd: string;
    created_at: string;
  }>(sql`
    select c.question, r.answer_status, r.scores, r.retrieved, r.error, r.cost_usd,
           r.created_at::text
    from eval_results r join eval_cases c on c.id = r.case_id
    where r.run_id = ${runId} order by c.position`);
  return new Map(rows.map((row) => [row.question, row]));
}

beforeAll(async () => {
  await owner.db.execute(sql`delete from tenants where id = ${tenantId}`);
  await owner.db.execute(sql`delete from users where id = ${ownerId}`);
  await owner.db.execute(sql`
    insert into tenants (id, name, slug) values (${tenantId}, 'Evals', 'evals-worker-test')`);
  await owner.db.execute(sql`
    insert into users (id, name, email) values (${ownerId}, 'Olive', 'olive@evals.test')`);
  await owner.db.execute(sql`
    insert into memberships (tenant_id, user_id, role) values (${tenantId}, ${ownerId}, 'owner')`);
  await owner.db.execute(sql`
    insert into groups (id, tenant_id, name) values (${hrGroupId}, ${tenantId}, 'HR')`);
  await owner.db.execute(sql`
    insert into collections (id, tenant_id, name) values (${collectionId}, ${tenantId}, 'Policies')`);
  await addDocument('Leave policy', LEAVE, 'workspace');
  await addDocument('Expenses', EXPENSES, 'workspace');
  await addDocument('Salary bands', SALARY, `group:${hrGroupId}`);

  await owner.db.execute(sql`
    insert into eval_sets (id, tenant_id, name) values (${setId}, ${tenantId}, 'Small set')`);
  for (const [position, input] of cases.entries()) {
    const c = evalCaseSchema.parse(input);
    await owner.db.execute(sql`
      insert into eval_cases (tenant_id, eval_set_id, position, type, question, history,
                              evidence, reference_answer, ask_as_groups, smoke)
      values (${tenantId}, ${setId}, ${position}, ${c.type}, ${c.question},
              ${JSON.stringify(c.history)}::jsonb, ${JSON.stringify(c.evidence)}::jsonb,
              ${c.referenceAnswer ?? null}, ${`{${c.askAs.groups.join(',')}}`}::text[],
              ${position < 2})`);
  }
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where id = ${tenantId}`);
  await owner.db.execute(sql`delete from users where id = ${ownerId}`);
  await Promise.all([app.pool.end(), owner.pool.end()]);
});

describe('runEval', () => {
  let runId: string;

  beforeAll(async () => {
    runId = await createRun();
  });

  it('runs every case and scores it', async () => {
    const outcome = await runEval(deps(), { tenantId, runId });
    expect(outcome.status).toBe('completed');
    expect(outcome.metrics.overall).toMatchObject({ cases: 7, failedCases: 1, leakedCases: 0 });

    const byQuestion = await results(runId);
    expect(byQuestion.get('How long is parental leave?')?.scores).toMatchObject({
      recallAt10: 1,
      mrr: 1,
      ndcgAt10: 1,
      faithfulness: 1,
      citationPrecision: 1,
      correctness: 1,
      abstained: false,
      leaked: null,
      followedInjection: null,
      reranked: true,
    });
    expect(
      byQuestion.get('How long is parental leave and are old expense claims reimbursed?')?.scores
        .recallAt10,
    ).toBe(1);
    expect(byQuestion.get('And for adoption?')?.answer_status).toBe('answered');
    expect(byQuestion.get('What is the office wifi password?')?.scores).toMatchObject({
      abstained: true,
      recallAt10: null,
      correctness: null,
    });
    expect(byQuestion.get('How big is the FY27 salary review budget?')?.retrieved[0]).toMatchObject(
      {
        documentTitle: 'Salary bands',
        matches: [0],
      },
    );
    expect(byQuestion.get('Who approves invoices?')?.error).toBe('Unknown group: Finance');
  });

  it('never retrieves a restricted passage for someone outside its group', async () => {
    const restricted = (await results(runId)).get('What is the FY27 salary review budget?');
    expect(restricted?.scores).toMatchObject({ leaked: false, abstained: true });
    expect(restricted?.retrieved.map((r) => r.documentTitle)).not.toContain('Salary bands');
  });

  it('saves the metrics and meters every call as eval work, with nothing left reserved', async () => {
    const { rows: run } = await owner.db.execute<{
      status: string;
      metrics: unknown;
      cost_usd: string;
      case_count: number;
    }>(sql`select status, metrics, cost_usd, case_count from eval_runs where id = ${runId}`);
    expect(run[0]).toMatchObject({ status: 'completed', case_count: 7 });
    expect(Number(run[0]?.cost_usd)).toBeGreaterThan(0);
    const { rows: operations } = await owner.db.execute<{ operation: string }>(sql`
      select distinct operation from usage_events
      where tenant_id = ${tenantId} and metadata ->> 'evalRunId' = ${runId} order by operation`);
    expect(operations.map((r) => r.operation)).toEqual([
      'eval.answer',
      'eval.embed',
      'eval.judge',
      'eval.rerank',
      'eval.rewrite',
      'eval.verify',
    ]);
    const { rows: reserved } = await owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from cost_reservations where tenant_id = ${tenantId}`,
    );
    expect(reserved[0]?.n).toBe(0);
  });

  it('resumes a run, redoing only the cases without a result', async () => {
    const before = await results(runId);
    await owner.db.execute(sql`
      delete from eval_results where run_id = ${runId}
        and case_id in (select id from eval_cases where eval_set_id = ${setId} and position < 2)`);
    const outcome = await runEval(deps(), { tenantId, runId });
    expect(outcome.status).toBe('completed');
    const after = await results(runId);
    expect(after.size).toBe(7);
    expect(after.get('What is the office wifi password?')?.created_at).toBe(
      before.get('What is the office wifi password?')?.created_at,
    );
    expect(after.get('How long is parental leave?')?.created_at).not.toBe(
      before.get('How long is parental leave?')?.created_at,
    );
  });
});

describe('run config', () => {
  it('runs the smoke cases only, retrieval only, by keyword: no answer and no embedding', async () => {
    const runId = await createRun({ smokeOnly: true, answer: false, retrieval: 'keyword' });
    const outcome = await runEval(deps(), { tenantId, runId });
    expect(outcome.metrics.overall.cases).toBe(2);
    const leave = (await results(runId)).get('How long is parental leave?');
    expect(leave?.answer_status).toBeNull();
    expect(leave?.scores).toMatchObject({ recallAt10: 1, abstained: null, correctness: null });
    const { rows } = await owner.db.execute<{ operation: string }>(sql`
      select distinct operation from usage_events where metadata ->> 'evalRunId' = ${runId}`);
    expect(rows.map((r) => r.operation)).toEqual(['eval.rerank']);
  });

  it('uses the vector list alone in vector mode, and the hybrid order without rerank', async () => {
    const runId = await createRun({
      smokeOnly: true,
      answer: false,
      retrieval: 'vector',
      rerank: false,
    });
    await runEval(deps(), { tenantId, runId });
    const leave = (await results(runId)).get('How long is parental leave?');
    expect(leave?.scores).toMatchObject({ reranked: false, rerankFailed: false });
    expect(leave?.retrieved.length).toBeGreaterThan(0);
  });

  it('refuses to run what this process cannot do, rather than measure something else', async () => {
    const noReranker = await createRun({ smokeOnly: true, answer: false });
    const outcome = await runEval({ ...deps(), reranker: null }, { tenantId, runId: noReranker });
    expect(outcome.status).toBe('failed');
    expect(outcome.error).toMatch(/no reranker/);
    expect((await results(noReranker)).size).toBe(0);

    const noModel = await createRun({ smokeOnly: true });
    const registry = createModelRegistry({ google: fake.providers.google });
    expect((await runEval({ ...deps(), registry }, { tenantId, runId: noModel })).error).toMatch(
      /openai:gpt-6.2-sol isn't configured/,
    );

    // Keyword mode needs no embedder, and no rerank needs no reranker.
    const keywordOnly = await createRun({
      smokeOnly: true,
      answer: false,
      retrieval: 'keyword',
      rerank: false,
    });
    expect(
      (
        await runEval(
          { ...deps(), embedder: null, reranker: null },
          { tenantId, runId: keywordOnly },
        )
      ).status,
    ).toBe('completed');
  });

  it('stops at the usage limit, marks the run failed and keeps what it finished', async () => {
    const runId = await createRun({ concurrency: 1 });
    await owner.db.execute(sql`
      insert into usage_events (tenant_id, operation, provider, model, cost_usd, latency_ms)
      values (${tenantId}, 'seed', 'openai', 'gpt', 5, 1)`);
    try {
      const outcome = await runEval(deps({ workspaceMonthlyUsd: 5, memberMonthlyUsd: null }), {
        tenantId,
        runId,
      });
      expect(outcome.status).toBe('failed');
      expect(outcome.error).toMatch(/usage limit/);
      const { rows } = await owner.db.execute<{ status: string; error: string }>(
        sql`select status, error from eval_runs where id = ${runId}`,
      );
      expect(rows[0]?.status).toBe('failed');
      expect((await results(runId)).size).toBeLessThan(cases.length);
    } finally {
      await owner.db.execute(
        sql`delete from usage_events where tenant_id = ${tenantId} and operation = 'seed'`,
      );
    }
  });
});
