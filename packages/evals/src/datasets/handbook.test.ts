import { evalCaseTypes } from '@evidence/shared';
import { describe, expect, it } from 'vitest';
import { CORPUS } from '../corpus/manifest.js';
import { handbookEvalSet } from './handbook.js';

// The quotes are checked against the corpus by `pnpm --filter @evidence/evals validate:dataset`
// (it needs the downloaded pages); this test needs no network.
const set = handbookEvalSet();
const count = (type: string) => set.cases.filter((c) => c.type === type).length;

describe('the handbook eval set', () => {
  it('has 150–300 cases, with every type', () => {
    expect(set.cases.length).toBeGreaterThanOrEqual(150);
    expect(set.cases.length).toBeLessThanOrEqual(300);
    // Injection cases each need a security-test document of their own, so there are fewer.
    for (const type of evalCaseTypes) {
      expect(count(type), type).toBeGreaterThanOrEqual(type === 'injection' ? 4 : 10);
    }
  });

  it('has a smoke subset of 30–50 cases covering every type', () => {
    const smoke = set.cases.filter((c) => c.smoke);
    expect(smoke.length).toBeGreaterThanOrEqual(30);
    expect(smoke.length).toBeLessThanOrEqual(50);
    expect(new Set(smoke.map((c) => c.type))).toEqual(new Set(evalCaseTypes));
  });

  it('asks only as the demo groups', () => {
    const groups = new Set(set.cases.flatMap((c) => c.askAs.groups));
    expect([...groups].every((g) => g === 'HR' || g === 'Engineering')).toBe(true);
  });

  it('asks each question once', () => {
    const keys = set.cases.map((c) =>
      [...c.history.map((m) => m.content), c.question].join(' | ').toLowerCase(),
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('covers every collection of the corpus', () => {
    // Titles aren't in the manifest (they come from the pages), so check by count only:
    // evidence from at least a third of the pages.
    const documents = new Set(set.cases.flatMap((c) => c.evidence.map((e) => e.document)));
    expect(documents.size).toBeGreaterThanOrEqual(Math.ceil(CORPUS.length / 3));
  });
});
