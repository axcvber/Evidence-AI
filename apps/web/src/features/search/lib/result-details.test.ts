import type { SearchCandidate } from '@evidence/shared';
import { describe, expect, it } from 'vitest';
import { fileTypeOf, pageRange } from './result-details';

const pagesOf = (pageStart: number | null, pageEnd: number | null) =>
  ({ pageStart, pageEnd }) as SearchCandidate;

describe('fileTypeOf', () => {
  it('names known types and shows others by extension', () => {
    expect(fileTypeOf('Handbook.docx')).toBe('Word');
    expect(fileTypeOf('notes.MD')).toBe('Markdown');
    expect(fileTypeOf('sheet.csv')).toBe('CSV');
  });
});

describe('pageRange', () => {
  it('shows one page, a span, or nothing', () => {
    expect(pageRange(pagesOf(4, 4))).toBe('p. 4');
    expect(pageRange(pagesOf(4, 5))).toBe('pp. 4–5');
    expect(pageRange(pagesOf(null, null))).toBeNull();
  });
});
