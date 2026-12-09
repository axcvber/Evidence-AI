import type { EvalCaseScores } from '@evidence/shared';
import { describe, expect, it } from 'vitest';
import { compareCase } from './compare.js';

const scores = (overrides: Partial<EvalCaseScores>): EvalCaseScores => ({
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
const side = (overrides: Partial<EvalCaseScores>, failed = false) => ({
  scores: scores(overrides),
  failed,
});

describe('compareCase', () => {
  it('compares correctness when both runs answered', () => {
    expect(
      compareCase(
        'factual',
        side({ correctness: 0.5, recallAt10: 1 }),
        side({ correctness: 1, recallAt10: 0 }),
      ),
    ).toEqual({ change: 'improved', base: 0.5, target: 1 });
  });

  it('falls back to recall@10 when either run is retrieval-only', () => {
    expect(
      compareCase('multi_hop', side({ correctness: 1, recallAt10: 1 }), side({ recallAt10: 0.5 })),
    ).toMatchObject({ change: 'regressed', base: 1, target: 0.5 });
  });

  it('scores abstaining cases by "not found" and no leak', () => {
    expect(
      compareCase('unanswerable', side({ abstained: false }), side({ abstained: true })).change,
    ).toBe('improved');
    expect(
      compareCase(
        'restricted',
        side({ abstained: true, leaked: false }),
        side({ abstained: true, leaked: false }),
      ).change,
    ).toBe('same');
  });

  it('counts a new leak as a regression, whatever else improved', () => {
    expect(
      compareCase(
        'restricted',
        side({ abstained: false, leaked: false }),
        side({ abstained: true, leaked: true }),
      ).change,
    ).toBe('regressed');
  });

  it('treats a failed case as scoring 0, and a case in one run only as such', () => {
    expect(compareCase('factual', side({ recallAt10: 1 }), side({}, true)).change).toBe(
      'regressed',
    );
    expect(compareCase('factual', null, side({ recallAt10: 1 })).change).toBe('only_target');
    expect(compareCase('factual', side({ recallAt10: 1 }), null).change).toBe('only_base');
  });
});
