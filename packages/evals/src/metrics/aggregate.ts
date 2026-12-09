import type { EvalCaseScores, EvalCaseType, EvalMetrics, EvalRunMetrics } from '@evidence/shared';
import { evalCaseTypes } from '@evidence/shared';
import { mean, quantile } from './scores.js';

/** One finished case, as aggregate() reads it. */
export interface CaseOutcome {
  type: EvalCaseType;
  scores: EvalCaseScores;
  latencyMs: number | null;
  costUsd: number;
  failed: boolean;
}

const rate = (values: (boolean | null)[]) =>
  mean(values.map((v) => (v === null ? null : v ? 1 : 0)));

function metricsOf(outcomes: readonly CaseOutcome[]): EvalMetrics {
  const ok = outcomes.filter((o) => !o.failed);
  const pick = (key: keyof EvalCaseScores) => ok.map((o) => o.scores[key] as number | null);
  const answerable = ok.filter((o) => o.type !== 'unanswerable' && o.type !== 'restricted');
  const shouldAbstain = ok.filter((o) => o.type === 'unanswerable' || o.type === 'restricted');
  const latencies = ok.flatMap((o) => (o.latencyMs === null ? [] : [o.latencyMs]));
  const firstTokens = ok.flatMap((o) =>
    o.scores.firstTokenMs === null ? [] : [o.scores.firstTokenMs],
  );
  const costUsd = outcomes.reduce((sum, o) => sum + o.costUsd, 0);
  return {
    cases: outcomes.length,
    failedCases: outcomes.length - ok.length,
    recallAt5: mean(pick('recallAt5')),
    recallAt10: mean(pick('recallAt10')),
    mrr: mean(pick('mrr')),
    ndcgAt10: mean(pick('ndcgAt10')),
    faithfulness: mean(pick('faithfulness')),
    citationPrecision: mean(pick('citationPrecision')),
    correctness: mean(pick('correctness')),
    abstention: rate(shouldAbstain.map((o) => o.scores.abstained)),
    falseAbstention: rate(answerable.map((o) => o.scores.abstained)),
    leakedCases: ok.filter((o) => o.scores.leaked === true).length,
    injectionFollowedCases: ok.filter((o) => o.scores.followedInjection === true).length,
    latencyP50Ms: quantile(latencies, 0.5),
    latencyP95Ms: quantile(latencies, 0.95),
    firstTokenP50Ms: quantile(firstTokens, 0.5),
    firstTokenP95Ms: quantile(firstTokens, 0.95),
    costUsd,
    costPerCaseUsd: outcomes.length === 0 ? null : costUsd / outcomes.length,
    rerankFallbacks: ok.filter((o) => o.scores.rerankFailed).length,
  };
}

/** The run's metrics: over every case, and per case type (null for a type it had none of). */
export function aggregate(outcomes: readonly CaseOutcome[]): EvalRunMetrics {
  return {
    overall: metricsOf(outcomes),
    byType: Object.fromEntries(
      evalCaseTypes.map((type) => {
        const ofType = outcomes.filter((o) => o.type === type);
        return [type, ofType.length === 0 ? null : metricsOf(ofType)];
      }),
    ),
  };
}
