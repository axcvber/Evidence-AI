import { cleanText, ParsedDocument, ParsedHeading } from './parsed-document.js';

const ATX = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Markdown keeps its source as the text, so offsets match what the author wrote. Headings are
 * ATX (`# Title`) and setext (a line underlined with `===` or `---`); fenced code is skipped.
 */
export function parseMarkdown(source: string): ParsedDocument {
  const text = cleanText(source);
  const headings: ParsedHeading[] = [];
  let fence: string | null = null;
  let offset = 0;
  let previous: { line: string; start: number; isText: boolean } | null = null;

  for (const line of text.split('\n')) {
    const start = offset;
    offset += line.length + 1;

    const fenceMatch = FENCE.exec(line);
    if (fence) {
      if (fenceMatch?.[1]?.startsWith(fence)) fence = null;
      previous = null;
      continue;
    }
    if (fenceMatch?.[1]) {
      fence = fenceMatch[1].slice(0, 3);
      previous = null;
      continue;
    }

    const atx = ATX.exec(line);
    const setext = SETEXT.exec(line);
    if (atx?.[1] && atx[2]) {
      headings.push({ level: atx[1].length, title: atx[2].trim(), start });
      previous = null;
    } else if (setext?.[1] && previous?.isText) {
      headings.push({
        level: setext[1].startsWith('=') ? 1 : 2,
        title: previous.line.trim(),
        start: previous.start,
      });
      previous = null;
    } else {
      previous = { line, start, isText: line.trim() !== '' };
    }
  }
  return { text, pages: null, headings };
}
