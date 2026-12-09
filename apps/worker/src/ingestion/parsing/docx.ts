import mammoth from 'mammoth';
import { ParseError } from './parse-error.js';
import { ParsedDocument, TextBuilder } from './parsed-document.js';
import { assertDocxWithinLimits } from './zip-limits.js';

// mammoth turns Word styles into a small set of HTML tags; these end a block of text.
const TAG = /<(\/?)([a-z0-9]+)[^>]*>/gi;
const BLOCK_TAGS = new Set(['p', 'li', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(html: string): string {
  return html.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X')) {
      return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    }
    if (name.startsWith('#')) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    return ENTITIES[name.toLowerCase()] ?? match;
  });
}

/** Turns mammoth's HTML into blocks: headings keep their level, everything else is a paragraph. */
export function htmlToDocument(html: string): ParsedDocument {
  const builder = new TextBuilder();
  let block = '';
  let last = 0;
  for (const match of html.matchAll(TAG)) {
    block += html.slice(last, match.index);
    last = match.index + match[0].length;
    const [, closing, rawName] = match;
    const name = rawName?.toLowerCase() ?? '';
    if (name === 'br') {
      block += '\n';
      continue;
    }
    if (!BLOCK_TAGS.has(name)) continue;
    // Opening or closing, a block tag ends the text before it (e.g. a <p> inside a <td>).
    const text = decodeEntities(block);
    block = '';
    const heading = /^h([1-6])$/.exec(name);
    if (closing && heading?.[1]) builder.addHeading(Number(heading[1]), text);
    else builder.addBlock(text);
  }
  builder.addBlock(decodeEntities(block + html.slice(last)));
  return builder.build();
}

/** Word documents through mammoth: headings from Word's heading styles, no pages. */
export async function parseDocx(bytes: Uint8Array): Promise<ParsedDocument> {
  assertDocxWithinLimits(bytes);
  let html: string;
  try {
    html = (await mammoth.convertToHtml({ buffer: Buffer.from(bytes) })).value;
  } catch {
    throw new ParseError(
      'DOCX_UNREADABLE',
      "This Word document can't be read (it may be damaged or not a .docx file).",
    );
  }
  return htmlToDocument(html);
}
