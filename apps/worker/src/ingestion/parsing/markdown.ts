import { cleanText, ParsedDocument, ParsedHeading } from './parsed-document.js';

const ATX = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * A heading's title as plain text: heading paths are shown to people and given to models, so
 * `## **Medical** [cover](/x) {#med}` becomes `Medical cover`. The text itself is unchanged.
 */
export function plainHeading(title: string): string {
  const plain = title
    .replace(/\s*\{#[^}]*\}\s*$/, '') // Hugo/kramdown anchor
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links and images keep their text
    .replace(/<[^>]*>/g, '') // inline HTML, e.g. <i class="fas fa-rocket"></i>
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_](?=\S)(.+?)(?<=\S)[*_](?=[^\w*]|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
  return plain || title.trim();
}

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
      headings.push({ level: atx[1].length, title: plainHeading(atx[2]), start });
      previous = null;
    } else if (setext?.[1] && previous?.isText) {
      headings.push({
        level: setext[1].startsWith('=') ? 1 : 2,
        title: plainHeading(previous.line),
        start: previous.start,
      });
      previous = null;
    } else {
      previous = { line, start, isText: line.trim() !== '' };
    }
  }
  return { text, pages: null, headings };
}
