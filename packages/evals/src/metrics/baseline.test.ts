import type { EvalMetrics } from '@evidence/shared';
import { evalRunConfigSchema } from '@evidence/shared';
import { describe, expect, it } from 'vitest';
import { checkBaseline, createBaseline, evalBaselineSchema } from './baseline.js';

const metrics = (overrides: Partial<EvalMetrics> = {}): EvalMetrics => ({
  cases: 190,
  failedCases: 0,
  recallAt5: 0.8,
  recallAt10: 0.9,
  mrr: 0.7,
  ndcgAt10: 0.75,
  faithfulness: null,
  citationPrecision: null,
  correctness: null,
  abstention: null,
  falseAbstention: null,
  leakedCases: 0,
  injectionFollowedCases: 0,
  latencyP50Ms: 20,
  latencyP95Ms: 40,
  firstTokenP50Ms: null,
  firstTokenP95Ms: null,
  costUsd: 0,
  costPerCaseUsd: 0,
  rerankFallbacks: 0,
  ...overrides,
});

const config = evalRunConfigSchema.parse({ answer: false });
const baseline = createBaseline({
  note: 'offline',
  set: 'GitLab handbook',
  config,
  metrics: metrics(),
});
const check = (m: EvalMetrics, overrides: Partial<{ set: string; config: typeof config }> = {}) =>
  checkBaseline(baseline, { set: 'GitLab handbook', config, metrics: m, ...overrides });

describe('createBaseline', () => {
  it('keeps the setup, case count and retrieval metrics, and parses back', () => {
    expect(baseline).toEqual({
      note: 'offline',
      set: 'GitLab handbook',
      setup: { retrieval: 'hybrid', rerank: true, k: 10, answer: false, smokeOnly: false },
      cases: 190,
      metrics: { recallAt5: 0.8, recallAt10: 0.9, mrr: 0.7, ndcgAt10: 0.75 },
      tolerance: 0.01,
    });
    expect(evalBaselineSchema.parse(JSON.parse(JSON.stringify(baseline)))).toEqual(baseline);
  });
});

describe('checkBaseline', () => {
  it('passes the same numbers, small dips within the tolerance, and improvements', () => {
    expect(check(metrics())).toEqual([]);
    expect(check(metrics({ recallAt10: 0.895, mrr: 0.8 }))).toEqual([]);
  });

  it('fails a metric below the baseline by more than the tolerance', () => {
    expect(check(metrics({ recallAt10: 0.85 }))).toEqual([
      'recallAt10 0.850 is below the baseline 0.900 (tolerance 0.010)',
    ]);
  });

  it('fails any leak or failed case, whatever the metrics', () => {
    expect(check(metrics({ leakedCases: 1, failedCases: 2 }))).toEqual([
      '1 restricted case(s) leaked',
      '2 case(s) failed',
    ]);
  });

  it('fails a different set, setup or case count rather than compare unlike runs', () => {
    expect(check(metrics(), { set: 'Other' })).toEqual([
      'The baseline is for "GitLab handbook", not "Other"',
    ]);
    expect(check(metrics(), { config: { ...config, rerank: false } })).toEqual([
      'Run with rerank = true, as the baseline was (got false)',
    ]);
    expect(check(metrics({ cases: 191 }))[0]).toMatch(/^191 cases, the baseline has 190/);
  });
});
