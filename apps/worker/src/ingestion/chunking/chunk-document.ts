import { createHash } from 'node:crypto';
import type { ParsedDocument, ParsedHeading, ParsedPage } from '../parsing/parsed-document.js';
import { countTokens } from './tokens.js';

export interface ChunkingOptions {
  /** A chunk keeps growing (across small subsections too) until it has at least this many. */
  minTokens: number;
  /** Never more than this (an embedding input is limited to 8,191). */
  maxTokens: number;
  /** About this many tokens of the previous chunk's end start the next one, in a section. */
  overlapTokens: number;
}

export const DEFAULT_CHUNKING: ChunkingOptions = {
  minTokens: 400,
  maxTokens: 800,
  overlapTokens: 60,
};

/** A passage of the document: always an exact slice `text.slice(charStart, charEnd)`. */
export interface DocumentChunk {
  index: number;
  text: string;
  /** SHA-256 of `text`, hex; a new version reuses the embeddings of unchanged chunks. */
  textHash: string;
  tokenCount: number;
  charStart: number;
  charEnd: number;
  /** Null for formats without pages. */
  pageStart: number | null;
  pageEnd: number | null;
  /** Titles from the top heading down to the one the chunk is under. */
  headingPath: string[];
}

/** A span of the text with its tokens, inside one section. */
interface Piece {
  start: number;
  end: number;
  tokens: number;
  /** Index into the headings of the section it belongs to, or -1 before the first heading. */
  section: number;
  isHeading: boolean;
}

/** Splits `[start, end)` at blank lines into trimmed, non-empty spans. */
function paragraphs(text: string, start: number, end: number): [number, number][] {
  const spans: [number, number][] = [];
  const gap = /\n[ \t]*\n\s*/g;
  gap.lastIndex = start;
  let from = start;
  for (let match = gap.exec(text); match && match.index < end; match = gap.exec(text)) {
    spans.push([from, match.index]);
    from = match.index + match[0].length;
  }
  spans.push([from, end]);
  return spans.flatMap(([s, e]) => trimSpan(text, s, e));
}

function trimSpan(text: string, start: number, end: number): [number, number][] {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(text[s] ?? '')) s++;
  while (e > s && /\s/.test(text[e - 1] ?? '')) e--;
  return s < e ? [[s, e]] : [];
}

/** Sentences (or lines) of a span, each with its trailing whitespace. */
function sentences(text: string, start: number, end: number): [number, number][] {
  const spans: [number, number][] = [];
  const sentence = /[^.!?\n]*(?:[.!?]+["')\]]*|\n|$)\s*/g;
  sentence.lastIndex = start;
  while (sentence.lastIndex < end) {
    const from = sentence.lastIndex;
    const match = sentence.exec(text);
    if (!match || match[0].length === 0) break;
    spans.push([from, Math.min(from + match[0].length, end)]);
  }
  return spans;
}

/** Splits a span that is too long into pieces of at most `max` tokens: sentences, then words. */
function splitLong(text: string, start: number, end: number, max: number): [number, number][] {
  const result: [number, number][] = [];
  const push = (s: number, e: number) => result.push(...trimSpan(text, s, e));
  let from = start;
  let tokens = 0;
  for (const [s, e] of sentences(text, start, end)) {
    const size = countTokens(text.slice(s, e));
    if (size > max) {
      if (s > from) push(from, s);
      for (let at = s; at < e;) {
        const [ws, we] = splitWords(text, at, e, max);
        push(ws, we);
        at = we;
      }
      from = e;
      tokens = 0;
    } else if (tokens + size > max) {
      push(from, s);
      from = s;
      tokens = size;
    } else {
      tokens += size;
    }
  }
  if (from < end) push(from, end);
  return result;
}

/**
 * Last resort for one huge sentence: the longest run of whole words from `start` that fits,
 * or raw characters when a single "word" is too long (e.g. an encoded blob).
 */
function splitWords(text: string, start: number, end: number, max: number): [number, number] {
  let e = start;
  const word = /\S+\s*/g;
  word.lastIndex = start;
  for (let match = word.exec(text); match && match.index < end; match = word.exec(text)) {
    const next = Math.min(match.index + match[0].length, end);
    if (countTokens(text.slice(start, next)) > max) break;
    e = next;
  }
  if (e === start) e = start + longestFittingPrefix(text, start, end, max);
  return [start, e];
}

/** The longest prefix of `[start, end)` within `max` tokens (at least one character). */
function longestFittingPrefix(text: string, start: number, end: number, max: number): number {
  let low = 1;
  let high = end - start;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (countTokens(text.slice(start, start + mid)) <= max) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** The heading index each position belongs to, and each heading's path of titles. */
function headingPaths(headings: ParsedHeading[]): string[][] {
  const stack: ParsedHeading[] = [];
  return headings.map((heading) => {
    while (stack.length > 0 && (stack.at(-1)?.level ?? 0) >= heading.level) stack.pop();
    stack.push(heading);
    return stack.map((h) => h.title);
  });
}

/** Cuts the text into pieces no larger than `max`, each knowing its section. */
function pieces(doc: ParsedDocument, max: number): Piece[] {
  const { text } = doc;
  const headings = [...doc.headings].sort((a, b) => a.start - b.start);
  // Section boundaries: each heading starts one, and its title line is a piece of its own.
  const cuts = new Set<number>([0, text.length]);
  for (const heading of headings) {
    cuts.add(heading.start);
    const lineEnd = text.indexOf('\n', heading.start);
    cuts.add(lineEnd === -1 ? text.length : lineEnd);
  }
  const sorted = [...cuts].sort((a, b) => a - b);

  const result: Piece[] = [];
  let section = -1;
  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i] ?? 0;
    const end = sorted[i + 1] ?? text.length;
    while (section + 1 < headings.length && (headings[section + 1]?.start ?? Infinity) <= start) {
      section++;
    }
    const isHeading = headings[section]?.start === start;
    for (const [s, e] of paragraphs(text, start, end)) {
      const tokens = countTokens(text.slice(s, e));
      const spans = tokens > max ? splitLong(text, s, e, max) : [[s, e] as [number, number]];
      for (const [ps, pe] of spans) {
        const pieceTokens = spans.length === 1 ? tokens : countTokens(text.slice(ps, pe));
        result.push({ start: ps, end: pe, tokens: pieceTokens, section, isHeading });
      }
    }
  }
  return result;
}

function pageRange(pages: ParsedPage[] | null, start: number, end: number) {
  if (!pages) return { pageStart: null, pageEnd: null };
  const at = (offset: number) =>
    pages.find((page) => offset < page.end)?.number ?? pages.at(-1)?.number ?? null;
  return { pageStart: at(start), pageEnd: at(Math.max(start, end - 1)) };
}

/** Where the next chunk should start so it repeats about `overlap` tokens of `piece`'s end. */
function overlapStart(text: string, piece: Piece, overlap: number): number {
  if (overlap <= 0) return piece.end;
  let start = piece.end;
  let tokens = 0;
  for (const [s, e] of sentences(text, piece.start, piece.end).reverse()) {
    tokens += countTokens(text.slice(s, e));
    if (tokens > overlap) break;
    start = s;
  }
  return start;
}

/**
 * Splits a parsed document into passages for search. Structure first: chunks follow sections
 * and paragraphs, and only a paragraph longer than `maxTokens` is split (by sentence, then
 * word). A small subsection joins its parent's chunk rather than standing alone; a new section
 * at the same or a higher level always starts a new chunk. Consecutive chunks of one section
 * overlap by about `overlapTokens`, so a passage cut at a boundary is still found whole.
 */
export function chunkDocument(
  doc: ParsedDocument,
  options: ChunkingOptions = DEFAULT_CHUNKING,
): DocumentChunk[] {
  const { text } = doc;
  const headings = [...doc.headings].sort((a, b) => a.start - b.start);
  const paths = headingPaths(headings);
  const all = pieces(doc, options.maxTokens);

  // Tokens of each section, including its subsections, to decide whether it fits a chunk.
  const sectionTokens = new Map<number, number>();
  for (let i = 0; i < headings.length; i++) {
    const level = headings[i]?.level ?? 1;
    let end = headings.findIndex((h, j) => j > i && h.level <= level);
    if (end === -1) end = headings.length;
    sectionTokens.set(
      i,
      all.filter((p) => p.section >= i && p.section < end).reduce((sum, p) => sum + p.tokens, 0),
    );
  }

  const chunks: DocumentChunk[] = [];
  let current: { start: number; end: number; tokens: number; section: number } | null = null;

  const flush = () => {
    if (!current) return;
    const chunkText = text.slice(current.start, current.end);
    chunks.push({
      index: chunks.length,
      text: chunkText,
      textHash: createHash('sha256').update(chunkText).digest('hex'),
      tokenCount: countTokens(chunkText),
      charStart: current.start,
      charEnd: current.end,
      ...pageRange(doc.pages, current.start, current.end),
      headingPath: current.section >= 0 ? (paths[current.section] ?? []) : [],
    });
    current = null;
  };

  let previous: Piece | null = null;
  for (const piece of all) {
    if (current && piece.isHeading) {
      // Text before the first heading is no section's parent.
      const ownLevel = headings[current.section]?.level ?? Number.POSITIVE_INFINITY;
      const level = headings[piece.section]?.level ?? 1;
      const fits =
        current.tokens + (sectionTokens.get(piece.section) ?? piece.tokens) <= options.maxTokens;
      // A small subsection joins its parent; anything else starts a new chunk.
      if (current.tokens >= options.minTokens || level <= ownLevel || !fits) flush();
    } else if (current && current.tokens + piece.tokens > options.maxTokens) {
      const last = previous;
      flush();
      if (last?.section === piece.section) {
        const start = overlapStart(text, last, options.overlapTokens);
        if (start < last.end) {
          current = {
            start,
            end: last.end,
            tokens: countTokens(text.slice(start, last.end)),
            section: piece.section,
          };
          // Never let the overlap push the chunk past its limit.
          if (current.tokens + piece.tokens > options.maxTokens) current = null;
        }
      }
    }
    if (current) {
      current.end = piece.end;
      current.tokens += piece.tokens;
    } else {
      current = {
        start: piece.start,
        end: piece.end,
        tokens: piece.tokens,
        section: piece.section,
      };
    }
    previous = piece;
  }
  flush();
  return chunks;
}
