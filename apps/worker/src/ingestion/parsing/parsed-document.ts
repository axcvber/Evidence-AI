import { ParseError } from './parse-error.js';

/** A heading and where it starts in `ParsedDocument.text`. */
export interface ParsedHeading {
  /** 1 is the top level. */
  level: number;
  title: string;
  start: number;
}

/** A page's range in `ParsedDocument.text` (end exclusive); pages are numbered from 1. */
export interface ParsedPage {
  number: number;
  start: number;
  end: number;
}

/**
 * The text of a file with its structure. Chunk offsets, heading paths and page ranges are all
 * worked out from this, so citations can point at the exact passage.
 */
export interface ParsedDocument {
  text: string;
  /** Only formats with pages (PDF); null otherwise. */
  pages: ParsedPage[] | null;
  /** In text order. */
  headings: ParsedHeading[];
}

/** Most text a single document may produce (about 1,000 dense pages). */
export const MAX_EXTRACTED_CHARS = 5_000_000;

export function tooMuchText(): ParseError {
  return new ParseError(
    'TOO_MUCH_TEXT',
    'This file has too much text to index. Split it into smaller documents.',
  );
}

/** Removes NUL bytes and makes line endings `\n`. */
export function cleanText(text: string): string {
  return text.replaceAll('\0', '').replace(/\r\n?/g, '\n');
}

/**
 * Builds the text block by block (paragraphs and headings separated by a blank line) and
 * records each heading's offset. Stops as soon as the text gets too long.
 */
export class TextBuilder {
  private readonly parts: string[] = [];
  private length = 0;
  readonly headings: ParsedHeading[] = [];

  /** Appends a block and returns its start offset, or null when it has no text. */
  addBlock(raw: string): number | null {
    const block = cleanText(raw).trim();
    if (!block) return null;
    if (this.length > 0) {
      this.parts.push('\n\n');
      this.length += 2;
    }
    const start = this.length;
    this.parts.push(block);
    this.length += block.length;
    if (this.length > MAX_EXTRACTED_CHARS) throw tooMuchText();
    return start;
  }

  addHeading(level: number, raw: string): void {
    const title = cleanText(raw).replace(/\s+/g, ' ').trim();
    const start = this.addBlock(title);
    if (start !== null) this.headings.push({ level, title, start });
  }

  build(): ParsedDocument {
    return { text: this.parts.join(''), pages: null, headings: this.headings };
  }
}
