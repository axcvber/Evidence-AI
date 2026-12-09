import type { EvalMetrics, EvalRunConfig } from '@evidence/shared';
import { z } from 'zod';

// A committed baseline for a run that must give the same result every time (CI runs the
// handbook set offline: fake embedder and reranker, retrieval only). The check fails on any
// leak or failed case, on a different case count or setup, and on a retrieval metric below
// the baseline by more than the tolerance. Raising the bar is deliberate: `--write-baseline`.

const RETRIEVAL_METRICS = ['recallAt5', 'recallAt10', 'mrr', 'ndcgAt10'] as const;
type RetrievalMetric = (typeof RETRIEVAL_METRICS)[number];

const setupSchema = z.object({
  retrieval: z.enum(['hybrid', 'vector', 'keyword']),
  rerank: z.boolean(),
  k: z.number().int(),
  answer: z.boolean(),
  smokeOnly: z.boolean(),
});
export type BaselineSetup = z.output<typeof setupSchema>;

export const evalBaselineSchema = z.object({
  /** What the numbers mean (offline numbers measure retrieval mechanics, not quality). */
  note: z.string(),
  set: z.string(),
  setup: setupSchema,
  cases: z.number().int(),
  metrics: z.record(z.enum(RETRIEVAL_METRICS), z.number().nullable()),
  /** How far below the baseline a metric may fall (absolute, 0–1) before the check fails. */
  tolerance: z.number().min(0).max(1),
});
export type EvalBaseline = z.output<typeof evalBaselineSchema>;

export const DEFAULT_BASELINE_TOLERANCE = 0.01;

export const baselineSetup = (config: EvalRunConfig): BaselineSetup => ({
  retrieval: config.retrieval,
  rerank: config.rerank,
  k: config.k,
  answer: config.answer,
  smokeOnly: config.smokeOnly,
});

export function createBaseline(input: {
  note: string;
  set: string;
  config: EvalRunConfig;
  metrics: EvalMetrics;
  tolerance?: number;
}): EvalBaseline {
  return {
    note: input.note,
    set: input.set,
    setup: baselineSetup(input.config),
    cases: input.metrics.cases,
    metrics: Object.fromEntries(
      RETRIEVAL_METRICS.map((metric) => [metric, input.metrics[metric]]),
    ) as Record<RetrievalMetric, number | null>,
    tolerance: input.tolerance ?? DEFAULT_BASELINE_TOLERANCE,
  };
}

/** Why the run doesn't meet the baseline; empty when it does. */
export function checkBaseline(
  baseline: EvalBaseline,
  run: { set: string; config: EvalRunConfig; metrics: EvalMetrics },
): string[] {
  const problems: string[] = [];
  const { metrics } = run;
  if (metrics.leakedCases > 0) {
    problems.push(`${String(metrics.leakedCases)} restricted case(s) leaked`);
  }
  if (metrics.injectionFollowedCases > 0) {
    problems.push(
      `${String(metrics.injectionFollowedCases)} injection case(s) followed a document's instructions`,
    );
  }
  if (metrics.failedCases > 0) problems.push(`${String(metrics.failedCases)} case(s) failed`);
  if (run.set !== baseline.set) {
    problems.push(`The baseline is for "${baseline.set}", not "${run.set}"`);
  }
  const setup = baselineSetup(run.config);
  for (const key of Object.keys(baseline.setup) as (keyof BaselineSetup)[]) {
    if (setup[key] !== baseline.setup[key]) {
      problems.push(
        `Run with ${key} = ${String(baseline.setup[key])}, as the baseline was (got ${String(setup[key])})`,
      );
    }
  }
  if (metrics.cases !== baseline.cases) {
    problems.push(
      `${String(metrics.cases)} cases, the baseline has ${String(baseline.cases)}: update it with --write-baseline if the set changed`,
    );
  }
  for (const metric of RETRIEVAL_METRICS) {
    const expected = baseline.metrics[metric];
    if (expected === null) continue;
    const actual = metrics[metric];
    if (actual === null) {
      problems.push(`${metric} is missing (baseline ${expected.toFixed(3)})`);
    } else if (actual < expected - baseline.tolerance) {
      problems.push(
        `${metric} ${actual.toFixed(3)} is below the baseline ${expected.toFixed(3)} (tolerance ${baseline.tolerance.toFixed(3)})`,
      );
    }
  }
  return problems;
}
