import type { ChatCitation, CitationVerdict } from '@evidence/shared';

/**
 * An answer as blocks to render: the small Markdown subset the answer prompt allows
 * (paragraphs, `-`/`*`/`1.` lists, `**bold**`, inline code), with each `[n]` as a citation
 * and the sentences whose citations don't hold flagged. It works on the raw text's offsets,
 * so the sentence ranges of the citation check (offsets in the same text) line up exactly.
 */
export type Inline =
  | {
      type: 'text';
      text: string;
      bold: boolean;
      code: boolean;
      /** The sentence's citations don't back it (unsupported or no such source). */
      flagged: boolean;
      /** Last piece of a flagged sentence: where its warning goes. */
      flagEnd: boolean;
    }
  | {
      type: 'cite';
      n: number;
      /** Null until the check's verdicts arrive (while streaming). */
      verdict: CitationVerdict | null;
    };

export type Block =
  | { type: 'paragraph'; lines: Inline[][] }
  | { type: 'heading'; inlines: Inline[] }
  | { type: 'list'; ordered: boolean; items: Inline[][] };

const MARKER = /\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/y;
const BULLET = /^\s*[-*•]\s+/;
const NUMBERED = /^\s*\d{1,3}[.)]\s+/;
const HEADING = /^\s*#{1,6}\s+/;
/** A citation still arriving at the end of a streamed text: `[`, `[1`, `[1,`. */
const PARTIAL_MARKER = /\[\d{0,3}(?:\s*,\s*\d{0,3})*$/;

const FLAGGED: readonly CitationVerdict[] = ['unsupported', 'invalid_source'];

interface Sentence {
  start: number;
  end: number;
  flagged: boolean;
}

/** One entry per checked sentence, flagged when any of its citations doesn't hold. */
function sentencesOf(citations: readonly ChatCitation[]): Sentence[] {
  const byRange = new Map<string, Sentence>();
  for (const c of citations) {
    const key = `${String(c.sentenceStart)}:${String(c.sentenceEnd)}`;
    const sentence = byRange.get(key) ?? {
      start: c.sentenceStart,
      end: c.sentenceEnd,
      flagged: false,
    };
    sentence.flagged ||= FLAGGED.includes(c.verdict);
    byRange.set(key, sentence);
  }
  return [...byRange.values()].sort((a, b) => a.start - b.start);
}

/**
 * The verdict of the `[n]` written at `offset`: the citation of `n` from the last sentence
 * starting at or before it (markers after a full stop belong to the sentence before).
 */
function verdictAt(
  citations: readonly ChatCitation[],
  n: number,
  offset: number,
): CitationVerdict | null {
  let found: ChatCitation | null = null;
  for (const c of citations) {
    if (
      c.n === n &&
      c.sentenceStart <= offset &&
      (!found || c.sentenceStart >= found.sentenceStart)
    ) {
      found = c;
    }
  }
  return found?.verdict ?? null;
}

/** Splits `[start, end)` at the flagged sentences' edges. */
function textPieces(
  text: string,
  start: number,
  end: number,
  style: { bold: boolean; code: boolean },
  sentences: readonly Sentence[],
): Inline[] {
  const cuts = new Set([start, end]);
  for (const s of sentences) {
    if (!s.flagged) continue;
    if (s.start > start && s.start < end) cuts.add(s.start);
    if (s.end > start && s.end < end) cuts.add(s.end);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const pieces: Inline[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i] ?? start;
    const b = points[i + 1] ?? end;
    const sentence = sentences.find((s) => s.flagged && s.start <= a && b <= s.end);
    pieces.push({
      type: 'text',
      text: text.slice(a, b),
      ...style,
      flagged: Boolean(sentence),
      flagEnd: false,
    });
  }
  return pieces;
}

/** The inlines of `text[start, end)`: text runs, bold, inline code and citations. */
function inlinesOf(
  text: string,
  start: number,
  end: number,
  citations: readonly ChatCitation[],
  sentences: readonly Sentence[],
): Inline[] {
  const inlines: Inline[] = [];
  let bold = false;
  let runStart = start;
  const flush = (to: number) => {
    if (to > runStart)
      inlines.push(...textPieces(text, runStart, to, { bold, code: false }, sentences));
  };
  let i = start;
  while (i < end) {
    if (text.startsWith('**', i)) {
      flush(i);
      bold = !bold;
      i += 2;
      runStart = i;
      continue;
    }
    if (text[i] === '`') {
      const close = text.indexOf('`', i + 1);
      if (close !== -1 && close < end) {
        flush(i);
        inlines.push(...textPieces(text, i + 1, close, { bold, code: true }, sentences));
        i = close + 1;
        runStart = i;
        continue;
      }
    }
    if (text[i] === '[') {
      MARKER.lastIndex = i;
      const match = MARKER.exec(text);
      if (match && i + match[0].length <= end) {
        flush(i);
        // A space before a marker reads better as part of the chip's margin.
        const last = inlines.at(-1);
        if (last?.type === 'text' && !last.code) last.text = last.text.replace(/\s+$/, '');
        for (const part of (match[1] ?? '').split(',')) {
          const n = Number(part.trim());
          inlines.push({ type: 'cite', n, verdict: verdictAt(citations, n, i) });
        }
        i += match[0].length;
        runStart = i;
        continue;
      }
    }
    i++;
  }
  flush(end);
  markFlagEnds(inlines);
  return inlines.filter((inline) => inline.type === 'cite' || inline.text.length > 0);
}

/** The warning goes after a flagged sentence's last text, past the citations that follow it. */
function markFlagEnds(inlines: Inline[]): void {
  for (let i = 0; i < inlines.length; i++) {
    const inline = inlines[i];
    if (inline?.type !== 'text' || !inline.flagged) continue;
    const next = inlines.slice(i + 1).find((x) => x.type === 'text' && x.text.trim().length > 0);
    if (!next || (next.type === 'text' && !next.flagged)) inline.flagEnd = true;
  }
}

/**
 * Parses an answer for display. `citations` is null while the answer is streaming (chips
 * without verdicts, nothing flagged); `streaming` hides a citation still arriving at the end.
 */
export function answerBlocks(
  answer: string,
  citations: readonly ChatCitation[] | null,
  options: { streaming?: boolean } = {},
): Block[] {
  const text = options.streaming ? answer.replace(PARTIAL_MARKER, '') : answer;
  const checked = citations ?? [];
  const sentences = sentencesOf(checked);
  const blocks: Block[] = [];
  let offset = 0;

  for (const line of text.split('\n')) {
    const lineStart = offset;
    const lineEnd = lineStart + line.length;
    offset = lineEnd + 1;
    if (!line.trim()) {
      blocks.push({ type: 'paragraph', lines: [] }); // a blank line ends the paragraph
      continue;
    }
    const prefix = BULLET.exec(line) ?? NUMBERED.exec(line) ?? HEADING.exec(line);
    const inlines = inlinesOf(
      text,
      lineStart + (prefix?.[0].length ?? 0),
      lineEnd,
      checked,
      sentences,
    );
    const previous = blocks.at(-1);
    if (prefix && HEADING.test(line)) {
      blocks.push({ type: 'heading', inlines });
    } else if (prefix) {
      const ordered = NUMBERED.test(line);
      if (previous?.type === 'list' && previous.ordered === ordered) previous.items.push(inlines);
      else blocks.push({ type: 'list', ordered, items: [inlines] });
    } else if (previous?.type === 'paragraph' && previous.lines.length > 0) {
      previous.lines.push(inlines);
    } else {
      blocks.push({ type: 'paragraph', lines: [inlines] });
    }
  }
  return blocks.filter((block) => block.type !== 'paragraph' || block.lines.length > 0);
}
