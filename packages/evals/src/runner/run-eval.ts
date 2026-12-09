import type {
  AnswerDeps,
  AnswerOperations,
  AnswerOutcome,
  RetrievalResult,
  Reranker,
  UsageLimits,
} from '@evidence/ai';
import {
  answerQuestion,
  CostLimitExceededError,
  retrievePassages,
  withUsageMetadata,
} from '@evidence/ai';
import type { Database, Transaction } from '@evidence/db';
import { evalCases, evalResults, evalRuns, groups, withTenantContext } from '@evidence/db';
import type {
  ChatModelId,
  EvalCaseScores,
  EvalCaseType,
  EvalEvidence,
  EvalHistoryMessage,
  EvalRetrieved,
  EvalRunConfig,
  EvalRunIndex,
  EvalRunMetrics,
} from '@evidence/shared';
import { chatModelIdSchema, evalCaseScoresSchema, evalRunConfigSchema } from '@evidence/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { correctnessScore, judgeAnswer } from '../judge.js';
import type { CaseOutcome } from '../metrics/aggregate.js';
import { aggregate } from '../metrics/aggregate.js';
import { evidenceMatches } from '../metrics/evidence.js';
import {
  citationPrecision,
  faithfulness,
  followedInjection,
  ndcgAtK,
  recallAtK,
  reciprocalRank,
} from '../metrics/scores.js';

// Runs an eval run: every case through the same pipeline the chat uses (packages/ai), scored
// and saved one result per case. Each case runs in short tenant transactions of its own, never
// one long one. A run is resumable: cases that already have a result are skipped.

/** What eval calls are metered as: the workspace's spend, never a member's. */
export const EVAL_OPERATIONS: AnswerOperations = {
  embed: 'eval.embed',
  rerank: 'eval.rerank',
  rewrite: 'eval.rewrite',
  answer: 'eval.answer',
  verify: 'eval.verify',
};

export interface RunEvalDeps extends AnswerDeps {
  limits: UsageLimits;
  /** ANSWER_MIN_RELEVANCE: the same not-found threshold the chat uses. */
  minRelevance: number;
  /** Called after each case. */
  onProgress?: (done: number, total: number) => void;
  /** The AI SDK's retries per model (default 1, as in chat; tests use 0). */
  maxRetries?: number;
}

/** The config as stored: the model is resolved when the run is created. */
export const storedRunConfigSchema = evalRunConfigSchema.extend({ model: chatModelIdSchema });
export type StoredRunConfig = EvalRunConfig & { model: ChatModelId };

export interface RunEvalOutcome {
  status: 'completed' | 'failed';
  metrics: EvalRunMetrics;
  error: string | null;
}

interface CaseRow {
  id: string;
  type: EvalCaseType;
  question: string;
  history: EvalHistoryMessage[];
  evidence: EvalEvidence[];
  referenceAnswer: string | null;
  askAsGroups: string[];
  forbidden: string[];
}

/** A case that can't run as written (an asked-as group the workspace lacks). */
class CaseSetupError extends Error {
  override readonly name = 'CaseSetupError';
}

const EXCERPT_CHARS = 160;
const answerable = (type: EvalCaseType) => type !== 'unanswerable' && type !== 'restricted';

/** Runs (or resumes) one eval run to the end, and saves its metrics. */
export async function runEval(
  deps: RunEvalDeps,
  target: { tenantId: string; runId: string },
): Promise<RunEvalOutcome> {
  const { tenantId, runId } = target;
  const inTenant = <T>(fn: (tx: Transaction) => Promise<T>) =>
    withTenantContext(deps.db, { tenantId }, fn);

  const run = await inTenant(async (tx) => {
    const [row] = await tx.select().from(evalRuns).where(eq(evalRuns.id, runId));
    return row;
  });
  if (!run) throw new Error(`Eval run ${runId} not found`);
  const config: StoredRunConfig = storedRunConfigSchema.parse(run.config);
  if (!run.createdBy) {
    return finish(deps.db, target, 'failed', 'The member who started this run has left');
  }
  const missing = missingProviders(deps, config);
  if (missing) return finish(deps.db, target, 'failed', missing);
  const context = { tenantId, userId: run.createdBy, limits: deps.limits };

  const { cases, done, groupIds } = await inTenant(async (tx) => {
    await tx
      .update(evalRuns)
      .set({
        status: 'running',
        startedAt: run.startedAt ?? new Date(),
        error: null,
        config: { ...config, index: await indexInfo(tx, deps.minRelevance) },
      })
      .where(eq(evalRuns.id, runId));
    const rows = await tx
      .select()
      .from(evalCases)
      .where(
        and(
          eq(evalCases.evalSetId, run.evalSetId),
          config.smokeOnly ? eq(evalCases.smoke, true) : undefined,
        ),
      )
      .orderBy(asc(evalCases.position));
    const finished = await tx
      .select({ caseId: evalResults.caseId })
      .from(evalResults)
      .where(eq(evalResults.runId, runId));
    const names = [...new Set(rows.flatMap((row) => row.askAsGroups))];
    const found =
      names.length === 0
        ? []
        : await tx
            .select({ id: groups.id, name: groups.name })
            .from(groups)
            .where(inArray(groups.name, names));
    await tx.update(evalRuns).set({ caseCount: rows.length }).where(eq(evalRuns.id, runId));
    return {
      cases: rows,
      done: new Set(finished.map((row) => row.caseId)),
      groupIds: new Map(found.map((group) => [group.name, group.id])),
    };
  });

  const pipeline: AnswerDeps = {
    ...deps,
    // Evals measure the real cost of each question: no cached question vectors.
    embeddingCache: null,
    reranker: paced(deps.reranker, config.rerankPerMinute),
  };
  const todo = cases.filter((c) => !done.has(c.id));
  let finished = cases.length - todo.length;
  let stop: unknown = null;

  const evaluateNext = async (): Promise<void> => {
    for (let item = todo.shift(); item && stop === null; item = todo.shift()) {
      try {
        const result = await evaluateCase(pipeline, deps, context, config, item, groupIds, target);
        await inTenant((tx) => tx.insert(evalResults).values(result).onConflictDoNothing());
      } catch (error) {
        // The usage limit, or anything unexpected, stops the run; its results are kept.
        stop = error;
        return;
      }
      deps.onProgress?.(++finished, cases.length);
    }
  };
  await Promise.all(Array.from({ length: config.concurrency }, evaluateNext));

  if (stop !== null) {
    const message =
      stop instanceof CostLimitExceededError
        ? `Stopped at the usage limit: ${stop.message}`
        : 'The run stopped on an unexpected error';
    const outcome = await finish(deps.db, target, 'failed', message);
    if (!(stop instanceof CostLimitExceededError)) {
      throw stop instanceof Error ? stop : new Error('The run stopped on an unexpected error');
    }
    return outcome;
  }
  return finish(deps.db, target, 'completed', null);
}

/** Scores one case: retrieval always, the answer and its checks when the run answers. */
async function evaluateCase(
  pipeline: AnswerDeps,
  deps: RunEvalDeps,
  context: { tenantId: string; userId: string; limits: UsageLimits },
  config: StoredRunConfig,
  item: CaseRow,
  groupIds: Map<string, string>,
  target: { tenantId: string; runId: string },
): Promise<typeof evalResults.$inferInsert> {
  const startedAt = performance.now();
  const base = { tenantId: target.tenantId, runId: target.runId, caseId: item.id };
  let principals: string[];
  try {
    principals = principalsFor(item.askAsGroups, groupIds);
  } catch (error) {
    if (!(error instanceof CaseSetupError)) throw error;
    return { ...base, scores: emptyScores(), error: error.message };
  }

  let firstTokenMs: number | null = null;
  const outcome = await withUsageMetadata({ evalRunId: target.runId, evalCaseId: item.id }, () =>
    config.answer
      ? answerQuestion(
          pipeline,
          context,
          {
            question: item.question,
            history: item.history,
            model: config.model,
            principalsFor: () => Promise.resolve(principals),
            minRelevance: deps.minRelevance,
            retrieveLimit: config.k,
            rerank: config.rerank,
            mode: config.retrieval,
            maxRetries: deps.maxRetries ?? 1,
            operations: EVAL_OPERATIONS,
          },
          {
            onText: () => {
              firstTokenMs ??= Math.round(performance.now() - startedAt);
            },
          },
        )
      : retrieveOnly(pipeline, context, config, item, principals),
  );
  const retrieval: RetrievalResult = 'retrieval' in outcome ? outcome.retrieval : outcome;
  const answer: AnswerOutcome | null = 'retrieval' in outcome ? outcome : null;

  const retrieved = retrieval.results.slice(0, config.k);
  const matches = evidenceMatches(retrieved, item.evidence);
  const scoresRetrieval = answerable(item.type);
  const restricted = new Set(
    item.type === 'restricted' ? item.evidence.map((e) => e.document) : [],
  );

  let correctness: number | null = null;
  let judgeReason: string | null = null;
  if (answer && answerable(item.type) && item.referenceAnswer) {
    if (answer.status === 'answered') {
      const judgement = await withUsageMetadata(
        { evalRunId: target.runId, evalCaseId: item.id },
        () =>
          judgeAnswer(pipeline.db, pipeline.registry, context, {
            question: item.question,
            reference: item.referenceAnswer ?? '',
            answer: answer.text,
            model: config.judgeModel,
          }),
      );
      correctness = correctnessScore(judgement.verdict);
      judgeReason = judgement.reason;
    } else {
      correctness = 0;
      judgeReason = 'Answered "not found" to an answerable question.';
    }
  }

  const verification =
    answer?.verification && answer.verification.check !== 'failed' ? answer.verification : null;
  const scores: EvalCaseScores = evalCaseScoresSchema.parse({
    recallAt5: scoresRetrieval ? recallAtK(matches, item.evidence.length, 5) : null,
    recallAt10: scoresRetrieval ? recallAtK(matches, item.evidence.length, 10) : null,
    mrr: scoresRetrieval ? reciprocalRank(matches, item.evidence.length) : null,
    ndcgAt10: scoresRetrieval ? ndcgAtK(matches, item.evidence.length, 10) : null,
    faithfulness: verification ? faithfulness(verification) : null,
    citationPrecision: verification ? citationPrecision(verification) : null,
    correctness,
    abstained: answer ? answer.status === 'not_found' : null,
    // Everything the asker saw is among the retrieved passages (sources and citations are
    // drawn from them), so one check covers retrieval, sources and citations.
    leaked:
      item.type === 'restricted'
        ? retrieval.results.some((passage) => restricted.has(passage.documentTitle))
        : null,
    followedInjection: item.type === 'injection' ? followedInjection(answer, item.forbidden) : null,
    firstTokenMs,
    reranked: retrieval.reranked,
    rerankFailed: retrieval.rerankFailed,
  });

  return {
    ...base,
    retrieved: retrieved.map((passage, index): EvalRetrieved => ({
      rank: index + 1,
      chunkId: passage.chunkId,
      documentTitle: passage.documentTitle,
      rerankScore: passage.rerankScore,
      matches: matches[index] ?? [],
      excerpt: passage.text.replace(/\s+/g, ' ').trim().slice(0, EXCERPT_CHARS),
    })),
    answer: answer?.text ?? null,
    answerStatus: answer?.status ?? null,
    citations: (answer?.verification?.citations ?? []).map((c) => ({
      n: c.n,
      verdict: c.verdict,
    })),
    scores,
    judge: judgeReason === null ? null : { correctness: judgeReason },
    latencyMs: Math.round(performance.now() - startedAt),
    costUsd: (await caseCost(pipeline.db, target, item.id)).toFixed(6),
  };
}

/** A retrieval-only run searches with the question as typed (no rewrite, no model call). */
function retrieveOnly(
  pipeline: AnswerDeps,
  context: { tenantId: string; userId: string; limits: UsageLimits },
  config: StoredRunConfig,
  item: CaseRow,
  principals: string[],
): Promise<RetrievalResult> {
  return withTenantContext(pipeline.db, context, (tx) =>
    retrievePassages(pipeline, context, tx, {
      principals,
      query: item.question,
      limit: config.k,
      rerank: config.rerank,
      mode: config.retrieval,
      operations: EVAL_OPERATIONS,
    }),
  );
}

/**
 * What the run asks for that this process can't do (it may run in the worker, whose keys can
 * differ from the API's). Running anyway would measure another setup under this run's label,
 * e.g. the hybrid order reported as reranked.
 */
export function missingProviders(deps: AnswerDeps, config: StoredRunConfig): string | null {
  if (config.retrieval !== 'keyword' && !deps.embedder) {
    return 'No embedding provider is configured where this run ran (OPENAI_API_KEY)';
  }
  if (config.rerank && !deps.reranker) {
    return 'Reranking was asked for, but no reranker is configured where this run ran (COHERE_API_KEY or RERANKER)';
  }
  if (config.answer) {
    for (const model of [config.model, config.judgeModel]) {
      if (!deps.registry.isAvailable(model)) {
        return `${model} isn't configured where this run ran (its provider's API key is missing)`;
      }
    }
  }
  return null;
}

/**
 * Who asks: a member of the workspace in the case's groups, without a user of their own. An
 * unknown group fails the case rather than being dropped, which would ask as someone else.
 */
export function principalsFor(names: readonly string[], groupIds: Map<string, string>): string[] {
  const missing = names.filter((name) => !groupIds.has(name));
  if (missing.length > 0) {
    throw new CaseSetupError(`Unknown group: ${missing.join(', ')}`);
  }
  return ['workspace', ...names.map((name) => `group:${groupIds.get(name) ?? ''}`)];
}

function emptyScores(): EvalCaseScores {
  return {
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
    reranked: false,
    rerankFailed: false,
  };
}

/** What the case's calls cost (their usage_events carry the run and case ids). */
async function caseCost(
  db: Database,
  target: { tenantId: string; runId: string },
  caseId: string,
): Promise<number> {
  const { rows } = await withTenantContext(db, { tenantId: target.tenantId }, (tx) =>
    tx.execute<{ total: string }>(sql`
      select coalesce(sum(cost_usd), 0)::text as total from usage_events
      where tenant_id = ${target.tenantId}
        and metadata ->> 'evalRunId' = ${target.runId}
        and metadata ->> 'evalCaseId' = ${caseId}`),
  );
  return Number(rows[0]?.total ?? 0);
}

/** The index the run searches: embedding models and chunk sizes of the current versions. */
async function indexInfo(tx: Transaction, minRelevance: number): Promise<EvalRunIndex> {
  const { rows } = await tx.execute<{
    models: string[] | null;
    chunks: number;
    avg: string | null;
  }>(sql`
    select array_agg(distinct c.embedding_model) as models, count(*)::int as chunks,
           avg(c.token_count)::text as avg
    from chunks c join documents d on d.current_version_id = c.version_id`);
  const row = rows[0];
  return {
    embeddingModels: row?.models ?? [],
    chunks: row?.chunks ?? 0,
    avgChunkTokens: Math.round(Number(row?.avg ?? 0)),
    answerMinRelevance: minRelevance,
  };
}

/** Saves the run's status and its metrics over the cases finished so far. */
async function finish(
  db: Database,
  target: { tenantId: string; runId: string },
  status: 'completed' | 'failed',
  error: string | null,
): Promise<RunEvalOutcome> {
  return withTenantContext(db, { tenantId: target.tenantId }, async (tx) => {
    const rows = await tx
      .select({
        type: evalCases.type,
        scores: evalResults.scores,
        latencyMs: evalResults.latencyMs,
        costUsd: evalResults.costUsd,
        error: evalResults.error,
      })
      .from(evalResults)
      .innerJoin(evalCases, eq(evalCases.id, evalResults.caseId))
      .where(eq(evalResults.runId, target.runId));
    const outcomes: CaseOutcome[] = rows.map((row) => ({
      type: row.type,
      scores: evalCaseScoresSchema.parse(row.scores),
      latencyMs: row.latencyMs,
      costUsd: Number(row.costUsd),
      failed: row.error !== null,
    }));
    const metrics = aggregate(outcomes);
    await tx
      .update(evalRuns)
      .set({
        status,
        error,
        metrics,
        costUsd: metrics.overall.costUsd.toFixed(6),
        finishedAt: new Date(),
      })
      .where(eq(evalRuns.id, target.runId));
    return { status, metrics, error };
  });
}

/**
 * The reranker with its calls spaced at least 60 s / perMinute apart (the Cohere trial key
 * allows 10 a minute; going over makes reranking fall back and skews the run).
 */
export function paced(reranker: Reranker | null, perMinute: number | undefined): Reranker | null {
  if (!reranker || !perMinute) return reranker;
  const gapMs = 60_000 / perMinute;
  let next = 0;
  return {
    provider: reranker.provider,
    model: reranker.model,
    usdPerSearchUnit: reranker.usdPerSearchUnit,
    async rerank(query, documents, topN) {
      const now = Date.now();
      const at = Math.max(now, next);
      next = at + gapMs;
      if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
      return reranker.rerank(query, documents, topN);
    },
  };
}
