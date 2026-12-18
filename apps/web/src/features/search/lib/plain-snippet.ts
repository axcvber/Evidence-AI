// A search snippet of a Markdown upload is a slice of its raw text, so it can carry Markdown
// syntax (`**bold**`, `### `, `[label](/link)`). This drops those markers for display and moves
// the highlight ranges to match. The text stays plain: nothing is rendered as HTML.

/** Characters the patterns mark for removal (indexes into the snippet). */
const PATTERNS: { regex: RegExp; drop: (match: RegExpExecArray) => [number, number][] }[] = [
  // [label](target): keep the label, drop the brackets and the target.
  {
    regex: /\[([^\]\n]*)\]\([^)\s]*\)/g,
    drop: (m) => [
      [m.index, m.index + 1],
      [m.index + 1 + (m[1]?.length ?? 0), m.index + m[0].length],
    ],
  },
  // A link target whose `[label` was cut off before the snippet starts.
  { regex: /\]\([^)\s]*\)?/g, drop: (m) => [[m.index, m.index + m[0].length]] },
  // A bare link target in parentheses: (/handbook/…) or (https://…).
  { regex: /\((?:\/|https?:\/\/)[^)\s]*\)?/g, drop: (m) => [[m.index, m.index + m[0].length]] },
  // Heading markers with their space.
  {
    regex: /(^|\s)(#{1,6} )/g,
    drop: (m) => {
      const start = m.index + (m[1]?.length ?? 0);
      return [[start, start + (m[2]?.length ?? 0)]];
    },
  },
  // Emphasis and code markers, and backslash escapes.
  { regex: /\*+|__+|`+|\\(?=[^\w\s])/g, drop: (m) => [[m.index, m.index + m[0].length]] },
];

export function plainSnippet(
  text: string,
  highlights: [number, number][],
): { text: string; highlights: [number, number][] } {
  const keep = new Array<boolean>(text.length).fill(true);
  for (const { regex, drop } of PATTERNS) {
    for (const match of text.matchAll(regex)) {
      const found = Object.assign(match, { index: match.index });
      for (const [start, end] of drop(found)) keep.fill(false, start, end);
    }
  }
  // newIndex[i]: where character i (or the next kept one) lands in the plain text.
  const newIndex = new Array<number>(text.length + 1);
  let plain = '';
  for (let i = 0; i < text.length; i++) {
    newIndex[i] = plain.length;
    if (keep[i]) plain += text.charAt(i);
  }
  newIndex[text.length] = plain.length;
  const moved = highlights
    .filter(([start, end]) => start >= 0 && end <= text.length && start < end)
    .map(([start, end]): [number, number] => [newIndex[start] ?? 0, newIndex[end] ?? 0])
    .filter(([start, end]) => start < end);
  return { text: plain, highlights: moved };
}
