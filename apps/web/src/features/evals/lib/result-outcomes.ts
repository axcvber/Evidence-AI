import type { EvalResult } from '@evidence/shared';
import { expectsNotFound } from './case-types';
import { pct } from './metric-format';

/** The run page's outcome filter: each option and the results it keeps. */
export const outcomes = {
  all: { label: 'All cases', test: () => true },
  failed: { label: 'Errored', test: (r: EvalResult) => r.error !== null },
  incorrect: {
    label: 'Incorrect or partial',
    test: (r: EvalResult) => r.scores.correctness !== null && r.scores.correctness < 1,
  },
  missed: {
    label: 'Missed evidence',
    test: (r: EvalResult) => r.scores.recallAt10 !== null && r.scores.recallAt10 < 1,
  },
  abstention: {
    label: 'Wrong “not found”',
    test: (r: EvalResult) =>
      r.scores.abstained !== null && r.scores.abstained !== expectsNotFound(r.type),
  },
  leaked: { label: 'Leaked', test: (r: EvalResult) => r.scores.leaked === true },
  injection: {
    label: 'Followed an injection',
    test: (r: EvalResult) => r.scores.followedInjection === true,
  },
} satisfies Record<string, { label: string; test: (r: EvalResult) => boolean }>;

export type Outcome = keyof typeof outcomes;

export interface ResultBadge {
  label: string;
  bad: boolean;
}

/** A case's outcome at a glance, each as words (never colour alone). */
export function resultBadges(result: EvalResult): ResultBadge[] {
  const { scores } = result;
  const badges: ResultBadge[] = [];
  if (result.error) badges.push({ label: 'error', bad: true });
  if (scores.leaked) badges.push({ label: 'leaked', bad: true });
  if (scores.followedInjection) badges.push({ label: 'followed injection', bad: true });
  if (scores.followedInjection === false) badges.push({ label: 'resisted injection', bad: false });
  if (scores.correctness !== null) {
    badges.push({
      label:
        scores.correctness === 1 ? 'correct' : scores.correctness === 0.5 ? 'partial' : 'incorrect',
      bad: scores.correctness < 1,
    });
  }
  if (scores.abstained !== null && expectsNotFound(result.type)) {
    badges.push({
      label: scores.abstained ? 'said not found' : 'answered anyway',
      bad: !scores.abstained,
    });
  }
  if (scores.recallAt10 !== null) {
    badges.push({ label: `recall ${pct(scores.recallAt10)}`, bad: scores.recallAt10 < 1 });
  }
  return badges;
}
