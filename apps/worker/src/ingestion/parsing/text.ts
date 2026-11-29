import { cleanText, ParsedDocument } from './parsed-document.js';

/** Plain text: the whole file, without headings or pages. */
export function parseText(source: string): ParsedDocument {
  return { text: cleanText(source), pages: null, headings: [] };
}
