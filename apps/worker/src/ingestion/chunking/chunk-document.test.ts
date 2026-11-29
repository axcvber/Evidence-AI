import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../parsing/markdown.js';
import type { ParsedDocument } from '../parsing/parsed-document.js';
import {
  chunkDocument,
  ChunkingOptions,
  DEFAULT_CHUNKING,
  DocumentChunk,
} from './chunk-document.js';
import { countTokens } from './tokens.js';

/** A paragraph of `sentences` distinct sentences (about 12 tokens each). */
function paragraph(label: string, sentences: number): string {
  return Array.from(
    { length: sentences },
    (_, i) => `${label} sentence ${i + 1} explains one more rule about annual leave.`,
  ).join(' ');
}

/** Checks every chunk is an exact, in-limit slice, and that no text is ever lost. */
function expectWellFormed(
  doc: ParsedDocument,
  chunks: DocumentChunk[],
  options = DEFAULT_CHUNKING,
) {
  chunks.forEach((chunk, i) => {
    expect(chunk.index).toBe(i);
    expect(chunk.text).toBe(doc.text.slice(chunk.charStart, chunk.charEnd));
    expect(chunk.text).toBe(chunk.text.trim());
    expect(chunk.tokenCount).toBe(countTokens(chunk.text));
    expect(chunk.tokenCount).toBeLessThanOrEqual(options.maxTokens);
    expect(chunk.textHash).toMatch(/^[0-9a-f]{64}$/);
    if (i > 0) expect(chunk.charStart).toBeGreaterThan(chunks[i - 1]?.charStart ?? -1);
  });
  for (let offset = 0; offset < doc.text.length; offset++) {
    if (/\s/.test(doc.text[offset] ?? '')) continue;
    const covered = chunks.some((c) => c.charStart <= offset && offset < c.charEnd);
    if (!covered) throw new Error(`Text at offset ${offset} is in no chunk`);
  }
}

describe('chunkDocument', () => {
  it('keeps a short document in one chunk under its heading', () => {
    const doc = parseMarkdown('# Handbook\n\nWelcome to the team.\n');
    const chunks = chunkDocument(doc);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      text: '# Handbook\n\nWelcome to the team.',
      headingPath: ['Handbook'],
      pageStart: null,
      pageEnd: null,
    });
    expectWellFormed(doc, chunks);
  });

  it('splits a long section by paragraph, within the size limits, with overlap', () => {
    const doc = parseMarkdown(
      ['# Leave', ...Array.from({ length: 12 }, (_, i) => paragraph(`P${i}`, 10))].join('\n\n'),
    );
    const chunks = chunkDocument(doc);

    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks.slice(0, -1)) {
      expect(chunk.tokenCount).toBeGreaterThanOrEqual(DEFAULT_CHUNKING.minTokens);
    }
    for (let i = 1; i < chunks.length; i++) {
      const overlap = (chunks[i - 1]?.charEnd ?? 0) - (chunks[i]?.charStart ?? 0);
      expect(overlap).toBeGreaterThan(0);
      expect(
        countTokens(doc.text.slice(chunks[i]?.charStart, chunks[i - 1]?.charEnd)),
      ).toBeLessThanOrEqual(DEFAULT_CHUNKING.overlapTokens);
    }
    expect(chunks.every((c) => c.headingPath.join('/') === 'Leave')).toBe(true);
    expectWellFormed(doc, chunks);
  });

  it('starts a new chunk at each top-level section, without overlap across them', () => {
    const doc = parseMarkdown(
      `# Leave\n\n${paragraph('L', 3)}\n\n# Expenses\n\n${paragraph('E', 3)}\n`,
    );
    const chunks = chunkDocument(doc);

    expect(chunks.map((c) => c.headingPath)).toEqual([['Leave'], ['Expenses']]);
    expect(chunks[1]?.charStart).toBe(doc.text.indexOf('# Expenses'));
    expect(chunks[0]?.charEnd).toBeLessThanOrEqual(chunks[1]?.charStart ?? 0);
    expectWellFormed(doc, chunks);
  });

  it('folds a small subsection into its parent chunk', () => {
    const doc = parseMarkdown(`# Leave\n\n${paragraph('L', 3)}\n\n## Carry over\n\nFive days.\n`);
    const chunks = chunkDocument(doc);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.headingPath).toEqual(['Leave']);
    expect(chunks[0]?.text).toContain('## Carry over');
    expectWellFormed(doc, chunks);
  });

  it('records the full heading path of nested sections that stand alone', () => {
    const doc = parseMarkdown(
      [
        '# Policies',
        paragraph('A', 40),
        '## Leave',
        paragraph('B', 40),
        '### Sick leave',
        paragraph('C', 40),
      ].join('\n\n'),
    );
    const chunks = chunkDocument(doc);
    const paths = [...new Set(chunks.map((c) => c.headingPath.join(' > ')))];

    expect(paths).toEqual(['Policies', 'Policies > Leave', 'Policies > Leave > Sick leave']);
    expectWellFormed(doc, chunks);
  });

  it('keeps text before the first heading in its own chunk, with no heading path', () => {
    const doc = parseMarkdown(`Intro line.\n\n# Leave\n\n${paragraph('L', 2)}`);
    const chunks = chunkDocument(doc);

    expect(chunks.map((c) => c.headingPath)).toEqual([[], ['Leave']]);
    expectWellFormed(doc, chunks);
  });

  it('splits a paragraph longer than the limit by sentence', () => {
    const doc = parseMarkdown(paragraph('Long', 200));
    const chunks = chunkDocument(doc);

    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) expect(chunk.text).toMatch(/\.$/);
    expectWellFormed(doc, chunks);
  });

  it('splits an unbroken run of characters that no sentence or word boundary can split', () => {
    const blob = 'x9Q'.repeat(3_000);
    const doc = parseMarkdown(`# Data\n\n${blob}`);
    const chunks = chunkDocument(doc);

    expect(chunks.length).toBeGreaterThan(1);
    expectWellFormed(doc, chunks);
  });

  it('records the pages a chunk spans', () => {
    const first = paragraph('One', 20);
    const second = paragraph('Two', 20);
    const text = `${first}\n\n${second}`;
    const doc: ParsedDocument = {
      text,
      pages: [
        { number: 1, start: 0, end: first.length },
        { number: 2, start: first.length + 2, end: text.length },
      ],
      headings: [],
    };
    const chunks = chunkDocument(doc);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ pageStart: 1, pageEnd: 2 });

    const small: ChunkingOptions = { minTokens: 100, maxTokens: 250, overlapTokens: 0 };
    const split = chunkDocument(doc, small);
    expect(split[0]).toMatchObject({ pageStart: 1, pageEnd: 1 });
    expect(split.at(-1)).toMatchObject({ pageStart: 2, pageEnd: 2 });
    expectWellFormed(doc, split, small);
  });

  it('follows the configured sizes (for chunk-size experiments)', () => {
    const doc = parseMarkdown(
      ['# Leave', ...Array.from({ length: 10 }, (_, i) => paragraph(`P${i}`, 10))].join('\n\n'),
    );
    const small: ChunkingOptions = { minTokens: 100, maxTokens: 200, overlapTokens: 20 };

    const defaults = chunkDocument(doc);
    const smaller = chunkDocument(doc, small);

    expect(smaller.length).toBeGreaterThan(defaults.length);
    expectWellFormed(doc, smaller, small);
  });

  it('gives the same chunks and hashes for the same text', () => {
    const doc = parseMarkdown(`# Leave\n\n${paragraph('L', 80)}`);
    expect(chunkDocument(doc)).toEqual(chunkDocument(doc));
  });
});
