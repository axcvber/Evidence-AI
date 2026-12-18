import type { DocumentDetail } from '@evidence/shared';
import { describe, expect, it } from 'vitest';
import { chunksVersion, focusIndexFor, readPassageLink, shownVersionId } from './passage-link';

const document = {
  currentVersionId: 'v2',
  versions: [{ id: 'v2' }, { id: 'v1' }],
} as Pick<DocumentDetail, 'versions' | 'currentVersionId'>;
const params = (values: Record<string, string>) => (name: string) => values[name] ?? null;

describe('readPassageLink', () => {
  it('reads a passage number and its version', () => {
    expect(readPassageLink(params({ passage: '4', version: 'v1' }))).toEqual({
      passage: 4,
      version: 'v1',
    });
  });

  it('ignores a version without a passage, and a passage that is not a number', () => {
    expect(readPassageLink(params({ version: 'v1' }))).toEqual({ passage: null, version: null });
    expect(readPassageLink(params({ passage: 'x' }))).toEqual({ passage: null, version: null });
  });
});

describe('shownVersionId', () => {
  it('shows a version the document has, else the current one', () => {
    expect(shownVersionId(document, 'v1')).toBe('v1');
    expect(shownVersionId(document, 'other')).toBe('v2');
    expect(shownVersionId(document, null)).toBe('v2');
  });
});

describe('focusIndexFor', () => {
  it("opens at the link's passage only while its version is shown", () => {
    expect(focusIndexFor(document, 'v1', { passage: 3, version: 'v1' })).toBe(3);
    expect(focusIndexFor(document, 'v2', { passage: 3, version: null })).toBe(3);
    expect(focusIndexFor(document, 'v2', { passage: 3, version: 'v1' })).toBeNull();
  });
});

describe('chunksVersion', () => {
  it('asks for the current version without naming it', () => {
    expect(chunksVersion(document, 'v2')).toBeUndefined();
    expect(chunksVersion(document, 'v1')).toBe('v1');
  });
});
