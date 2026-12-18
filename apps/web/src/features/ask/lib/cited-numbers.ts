const MARKERS = /\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g;

/** The source numbers an answer cites with [n] or [n, m] markers. */
export function citedNumbers(text: string): Set<number> {
  const numbers = new Set<number>();
  for (const match of text.matchAll(MARKERS)) {
    for (const part of (match[1] ?? '').split(',')) numbers.add(Number(part.trim()));
  }
  return numbers;
}
