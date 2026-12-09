import { randomUUID } from 'node:crypto';
import { ownerQuery } from './documents.ts';

// No worker runs during e2e, so tests write finished eval runs themselves, as the worker
// would, in the seeded "Acme (dev)" workspace.

export const scores = (overrides: object) => ({
  recallAt5: null,
  recallAt10: null,
  mrr: null,
  ndcgAt10: null,
  faithfulness: null,
  citationPrecision: null,
  correctness: null,
  abstained: null,
  leaked: null,
  firstTokenMs: null,
  reranked: true,
  rerankFailed: false,
  ...overrides,
});

const metrics = (recall: number, correctness: number) => {
  const m = {
    cases: 2,
    failedCases: 0,
    recallAt5: recall,
    recallAt10: recall,
    mrr: recall,
    ndcgAt10: recall,
    faithfulness: 0.9,
    citationPrecision: 1,
    correctness,
    abstention: null,
    falseAbstention: 0,
    leakedCases: 0,
    latencyP50Ms: 1200,
    latencyP95Ms: 2400,
    firstTokenP50Ms: 400,
    firstTokenP95Ms: 800,
    costUsd: 0.02,
    costPerCaseUsd: 0.01,
    rerankFallbacks: 0,
  };
  return {
    overall: m,
    byType: { factual: m, multi_hop: null, follow_up: null, unanswerable: null, restricted: null },
  };
};

/** The passage of a document (from `indexedDocument`), for a run's retrieved list. */
export async function chunkOf(documentId: string): Promise<string> {
  const { rows } = await ownerQuery('select id from chunks where document_id = $1', [documentId]);
  return (rows[0] as { id: string }).id;
}

/**
 * A completed run of the set with one result per case (by position): its retrieved passages,
 * answer and the judge's reason. `minutesAgo` orders runs for the trend lines. Every result
 * retrieved `chunkId`: a passage of a workspace-wide document, since the run detail hides
 * passages (and answers) from documents the viewer can't read.
 */
export async function finishedRun(
  setId: string,
  minutesAgo: number,
  summary: { recall: number; correctness: number },
  results: Record<number, { scores: object; judge?: string; answer?: string; rank1?: string }>,
  chunkId: string,
): Promise<string> {
  const runId = randomUUID();
  const { rows } = await ownerQuery(
    `select s.tenant_id, (select m.user_id from memberships m where m.tenant_id = s.tenant_id
       and m.role = 'admin' limit 1) as user_id
     from eval_sets s where s.id = $1`,
    [setId],
  );
  const { tenant_id: tenantId, user_id: userId } = rows[0] as {
    tenant_id: string;
    user_id: string;
  };
  const config = {
    model: 'openai:gpt-6.2-sol',
    retrieval: 'hybrid',
    rerank: true,
    k: 10,
    answer: true,
    smokeOnly: false,
    judgeModel: 'openai:gpt-6.2-sol',
    concurrency: 2,
    index: {
      embeddingModels: ['fake-embedding'],
      chunks: 2,
      avgChunkTokens: 120,
      answerMinRelevance: 0.1,
    },
  };
  await ownerQuery(
    `insert into eval_runs (id, tenant_id, eval_set_id, status, config, metrics, case_count,
                            cost_usd, created_by, created_at, started_at, finished_at)
     values ($1, $2, $3, 'completed', $4, $5, 2, 0.02, $6, now() - ($7 || ' minutes')::interval,
             now() - ($7 || ' minutes')::interval, now() - ($7 || ' minutes')::interval)`,
    [
      runId,
      tenantId,
      setId,
      JSON.stringify(config),
      JSON.stringify(metrics(summary.recall, summary.correctness)),
      userId,
      String(minutesAgo),
    ],
  );
  const cases = await ownerQuery(
    'select id, position from eval_cases where eval_set_id = $1 order by position',
    [setId],
  );
  for (const row of cases.rows as { id: string; position: number }[]) {
    const result = results[row.position];
    if (!result) continue;
    const retrieved = [
      {
        rank: 1,
        chunkId,
        documentTitle: result.rank1 ?? 'Leave policy',
        rerankScore: 0.91,
        matches: result.rank1 ? [] : [0],
        excerpt: 'Parental leave lasts sixteen weeks.',
      },
    ];
    await ownerQuery(
      `insert into eval_results (tenant_id, run_id, case_id, retrieved, answer, answer_status,
                                 citations, scores, judge, latency_ms, cost_usd)
       values ($1, $2, $3, $4, $5, 'answered', '[{"n":1,"verdict":"supported"}]', $6, $7, 1200, 0.01)`,
      [
        tenantId,
        runId,
        row.id,
        JSON.stringify(retrieved),
        result.answer ?? 'Parental leave lasts sixteen weeks [1].',
        JSON.stringify(scores(result.scores)),
        result.judge ? JSON.stringify({ correctness: result.judge }) : null,
      ],
    );
  }
  return runId;
}
