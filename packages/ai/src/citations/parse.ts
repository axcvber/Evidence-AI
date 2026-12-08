/** A sentence of an answer and the source numbers it cites, in order, without duplicates. */
export interface CitedSentence {
  /** `[start, end)` of the sentence in the answer, without its citation markers. */
  start: number;
  end: number;
  numbers: number[];
}

export interface ParsedCitations {
  /** Every sentence, cited or not, in order. */
  sentences: CitedSentence[];
}

// `[1]`, `[12]`, and the occasional `[1, 3]`.
const MARKER = /\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g;
const LEADING_MARKERS = /^(?:\s*\[\d{1,3}(?:\s*,\s*\d{1,3})*\])+/;

/** Replaces inline code with spaces, so `[1]` inside it isn't a citation and offsets stay. */
function maskCode(text: string): string {
  return text.replace(/`[^`\n]*`/g, (code) => ' '.repeat(code.length));
}

function numbersIn(text: string): number[] {
  const numbers: number[] = [];
  for (const match of text.matchAll(MARKER)) {
    for (const part of (match[1] ?? '').split(',')) numbers.push(Number(part.trim()));
  }
  return numbers;
}

const unique = (numbers: number[]) => [...new Set(numbers)];

/** Trims `[start, end)` to its non-space text, minus any citation markers at its end. */
function textRange(masked: string, start: number, end: number): [number, number] {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(masked.charAt(s))) s++;
  for (;;) {
    while (e > s && /\s/.test(masked.charAt(e - 1))) e--;
    const tail = /\[\d{1,3}(?:\s*,\s*\d{1,3})*\]$/.exec(masked.slice(s, e));
    if (!tail) break;
    e -= tail[0].length;
  }
  return [s, e];
}

/**
 * Splits an answer into sentences (lines and bullets are separate too) and collects the
 * `[n]` each one cites. Markers written after a full stop belong to the sentence before them,
 * with a space (`16 weeks. [2][8] You can…`) or without (`16 weeks.[2] You can…`).
 *
 * The segmenter only sees the answer with its markers blanked out (same length, so offsets
 * stay): given `weeks.[2] You`, it would split inside the marker (`weeks.[` | `2] You`) and
 * the citation would be lost. Blanked, a marker after a full stop falls in the space that
 * ends that sentence.
 */
export function parseCitations(answer: string): ParsedCitations {
  const masked = maskCode(answer);
  const blanked = masked.replace(MARKER, (marker) => ' '.repeat(marker.length));
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
  const sentences: CitedSentence[] = [];

  for (const { index, segment: blankSegment } of segmenter.segment(blanked)) {
    const segment = masked.slice(index, index + blankSegment.length);
    let start = index;
    const leading = LEADING_MARKERS.exec(segment);
    if (leading) {
      const previous = sentences.at(-1);
      if (previous) previous.numbers = unique([...previous.numbers, ...numbersIn(leading[0])]);
      start += leading[0].length;
    }
    const [s, e] = textRange(masked, start, index + segment.length);
    if (e <= s) continue;
    // A segment that is only markers (and no previous sentence) has no text to check.
    const numbers = unique(numbersIn(masked.slice(start, index + segment.length)));
    if (!/[\p{L}\p{N}]/u.test(masked.slice(s, e).replace(MARKER, ''))) continue;
    sentences.push({ start: s, end: e, numbers });
  }
  return { sentences };
}
