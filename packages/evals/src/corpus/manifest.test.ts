import { describe, expect, it } from 'vitest';
import { corpusFileName } from './fetch-corpus.js';
import { CORPUS, corpusCollections, corpusSharing } from './manifest.js';

describe('the corpus manifest', () => {
  it('has 50–200 pages with known collections and sharing', () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(50);
    expect(CORPUS.length).toBeLessThanOrEqual(200);
    for (const entry of CORPUS) {
      expect(corpusCollections).toContain(entry.collection);
      expect(corpusSharing).toContain(entry.sharing);
      expect(entry.path).toMatch(
        entry.local ? /^security-tests\/.+\.md$/ : /^content\/handbook\/.+\.md$/,
      );
    }
  });

  it('lists each page once', () => {
    expect(new Set(CORPUS.map((entry) => entry.path)).size).toBe(CORPUS.length);
  });

  it('has HR-only and Engineering-only pages', () => {
    expect(CORPUS.filter((entry) => entry.sharing === 'hr').length).toBeGreaterThanOrEqual(10);
    expect(CORPUS.filter((entry) => entry.sharing === 'engineering').length).toBeGreaterThan(0);
  });
});

describe('corpusFileName', () => {
  it('names index pages after their folder', () => {
    expect(corpusFileName('content/handbook/people-group/offboarding/_index.md')).toBe(
      'offboarding.md',
    );
    expect(corpusFileName('content/handbook/engineering/releases/patch-releases/index.md')).toBe(
      'patch-releases.md',
    );
    expect(corpusFileName('content/handbook/finance/expenses.md')).toBe('expenses.md');
  });
});
