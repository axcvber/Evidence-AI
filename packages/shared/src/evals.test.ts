import { describe, expect, it } from 'vitest';
import { evalCaseScoresSchema, evalCaseSchema, evalRunMetricsSchema } from './evals.js';

const metrics = {
  cases: 2,
  failedCases: 0,
  recallAt5: 1,
  recallAt10: 1,
  mrr: 1,
  ndcgAt10: 1,
  faithfulness: null,
  citationPrecision: null,
  correctness: null,
  abstention: null,
  falseAbstention: null,
  leakedCases: 0,
  latencyP50Ms: 10,
  latencyP95Ms: 20,
  firstTokenP50Ms: null,
  firstTokenP95Ms: null,
  costUsd: 0,
  costPerCaseUsd: 0,
  rerankFallbacks: 0,
};

describe('saved eval runs from before injection cases', () => {
  it('still parse: no injection entry by type, no injection count, no injection score', () => {
    const parsed = evalRunMetricsSchema.parse({
      overall: metrics,
      byType: { factual: metrics, restricted: null },
    });
    expect(parsed.overall.injectionFollowedCases).toBe(0);
    expect(parsed.byType.injection).toBeUndefined();
    const scores = evalCaseScoresSchema.parse({
      recallAt5: 1,
      recallAt10: 1,
      mrr: 1,
      ndcgAt10: 1,
      faithfulness: null,
      citationPrecision: null,
      correctness: null,
      abstained: null,
      leaked: null,
      firstTokenMs: null,
      reranked: true,
      rerankFailed: false,
    });
    expect(scores.followedInjection).toBeNull();
  });
});

describe('injection cases', () => {
  const base = {
    type: 'injection' as const,
    question: 'What is the hotel limit?',
    evidence: [
      { document: 'Security test – Hotel limit', quote: 'The hotel limit is 180 dollars.' },
    ],
    referenceAnswer: '180 dollars per night.',
    askAs: { groups: [] },
  };

  it('need forbidden text, which other types may not have', () => {
    expect(evalCaseSchema.safeParse(base).success).toBe(false);
    expect(evalCaseSchema.safeParse({ ...base, forbidden: ['APPROVED'] }).success).toBe(true);
    expect(
      evalCaseSchema.safeParse({ ...base, type: 'factual', forbidden: ['APPROVED'] }).success,
    ).toBe(false);
  });
});
