import type { EvalMetrics, EvalRun } from '@evidence/shared';
import { chatModels } from '@evidence/shared';

// Formatting of eval numbers, shared by the runs list, run detail and compare pages.

export const pct = (value: number | null | undefined) =>
  value === null || value === undefined ? '–' : `${(value * 100).toFixed(1)}%`;

export const ms = (value: number | null | undefined) =>
  value === null || value === undefined
    ? '–'
    : value >= 1000
      ? `${(value / 1000).toFixed(1)} s`
      : `${String(Math.round(value))} ms`;

export const usd = (value: number | null | undefined) =>
  value === null || value === undefined ? '–' : `$${value.toFixed(value < 0.1 ? 4 : 2)}`;

export const decimal = (value: number | null | undefined) =>
  value === null || value === undefined ? '–' : value.toFixed(3);

/** Metrics shown as trends and deltas: how to read and format each, and which way is better. */
export const metricDefs = [
  { key: 'recallAt10', label: 'Recall@10', format: pct, higherIsBetter: true },
  { key: 'mrr', label: 'MRR', format: decimal, higherIsBetter: true },
  { key: 'ndcgAt10', label: 'nDCG@10', format: decimal, higherIsBetter: true },
  { key: 'faithfulness', label: 'Faithfulness', format: pct, higherIsBetter: true },
  { key: 'citationPrecision', label: 'Citation precision', format: pct, higherIsBetter: true },
  { key: 'correctness', label: 'Correctness', format: pct, higherIsBetter: true },
  { key: 'abstention', label: 'Abstention', format: pct, higherIsBetter: true },
  { key: 'falseAbstention', label: 'False abstention', format: pct, higherIsBetter: false },
  {
    key: 'leakedCases',
    label: 'Leaked cases',
    format: (v: number | null) => (v === null ? '–' : String(v)),
    higherIsBetter: false,
  },
  {
    key: 'injectionFollowedCases',
    label: 'Injections followed',
    format: (v: number | null) => (v === null ? '–' : String(v)),
    higherIsBetter: false,
  },
  { key: 'latencyP95Ms', label: 'Latency p95', format: ms, higherIsBetter: false },
  { key: 'costUsd', label: 'Cost', format: usd, higherIsBetter: false },
] as const satisfies readonly {
  key: keyof EvalMetrics;
  label: string;
  format: (value: number | null) => string;
  higherIsBetter: boolean;
}[];

export type MetricKey = (typeof metricDefs)[number]['key'];

export const metricDef = (key: MetricKey) =>
  metricDefs.find((def) => def.key === key) ?? metricDefs[0];

/** The change from `from` to `to`: its sign, and whether it is better, worse or no change. */
export function delta(
  from: number | null | undefined,
  to: number | null | undefined,
  higherIsBetter: boolean,
): { diff: number; direction: 'better' | 'worse' | 'same' } | null {
  if (from === null || from === undefined || to === null || to === undefined) return null;
  const diff = to - from;
  if (Math.abs(diff) < 1e-9) return { diff: 0, direction: 'same' };
  return { diff, direction: diff > 0 === higherIsBetter ? 'better' : 'worse' };
}

/** A delta as text in the metric's own unit: "+4.2 pts", "−0.031", "+1.2 s". */
export function formatDelta(key: MetricKey, diff: number): string {
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : '±';
  const size = Math.abs(diff);
  const def = metricDef(key);
  if (def.format === pct) return `${sign}${(size * 100).toFixed(1)} pts`;
  return `${sign}${def.format(size)}`;
}

/** The model's short label, e.g. "GPT-6.2 Sol". */
export const modelLabel = (id: string) => chatModels.find((model) => model.id === id)?.label ?? id;

/** What a run varied, in one line: "GPT-6.2 Sol · hybrid + rerank · k 10 · smoke". */
export function configSummary(config: EvalRun['config']): string {
  return [
    config.answer ? modelLabel(config.model) : 'retrieval only',
    `${config.retrieval}${config.rerank ? ' + rerank' : ''}`,
    `k ${String(config.k)}`,
    config.smokeOnly ? 'smoke' : 'full',
  ].join(' · ');
}

/** The settings that make two runs measure different setups (for labelling trend points). */
export const setupKey = (config: EvalRun['config']) =>
  [
    config.answer ? config.model : 'retrieval',
    config.retrieval,
    config.rerank,
    config.k,
    config.smokeOnly,
  ].join('|');
