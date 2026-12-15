import type { EvalResult } from '@evidence/shared';
import { describe, expect, it } from 'vitest';
import { outcomes, resultBadges } from './result-outcomes';

const result = (overrides: Partial<EvalResult>, scores: Partial<EvalResult['scores']> = {}) =>
  ({
    type: 'factual',
    error: null,
    ...overrides,
    scores: {
      correctness: null,
      recallAt10: null,
      abstained: null,
      leaked: false,
      followedInjection: null,
      ...scores,
    },
  }) as EvalResult;

describe('outcomes', () => {
  it('keeps the results each filter names', () => {
    expect(outcomes.incorrect.test(result({}, { correctness: 0.5 }))).toBe(true);
    expect(outcomes.incorrect.test(result({}, { correctness: 1 }))).toBe(false);
    expect(outcomes.missed.test(result({}, { recallAt10: 0.5 }))).toBe(true);
    expect(outcomes.leaked.test(result({}, { leaked: true }))).toBe(true);
  });

  it('flags a "not found" that was wrong either way', () => {
    expect(outcomes.abstention.test(result({ type: 'factual' }, { abstained: true }))).toBe(true);
    expect(outcomes.abstention.test(result({ type: 'restricted' }, { abstained: false }))).toBe(
      true,
    );
    expect(outcomes.abstention.test(result({ type: 'restricted' }, { abstained: true }))).toBe(
      false,
    );
  });
});

describe('resultBadges', () => {
  it('names correctness, recall and leaks in words', () => {
    expect(resultBadges(result({}, { correctness: 0.5, recallAt10: 1, leaked: true }))).toEqual([
      { label: 'leaked', bad: true },
      { label: 'partial', bad: true },
      { label: 'recall 100.0%', bad: false },
    ]);
  });

  it('says whether a case that should be "not found" was', () => {
    expect(resultBadges(result({ type: 'unanswerable' }, { abstained: false }))).toEqual([
      { label: 'answered anyway', bad: true },
    ]);
  });
});
