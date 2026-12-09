import { getDocumentProxy, getResolvedPDFJS } from 'unpdf';
import { ParseError } from './parse-error.js';
import {
  cleanText,
  MAX_EXTRACTED_CHARS,
  ParsedDocument,
  ParsedHeading,
  ParsedPage,
  tooMuchText,
} from './parsed-document.js';

export const MAX_PDF_PAGES = 2_000;
/** Longest a PDF may take to read; pages are checked against it one by one. */
export const PDF_PARSE_BUDGET_MS = 60_000;

export interface PdfParseOptions {
  budgetMs?: number;
  /** The clock, replaced in tests. */
  now?: () => number;
}

/** Throws once the time budget is spent; called between pages, which pdf.js reads one at a time. */
function deadline({ budgetMs = PDF_PARSE_BUDGET_MS, now = Date.now }: PdfParseOptions) {
  const end = now() + budgetMs;
  return () => {
    if (now() > end) {
      throw new ParseError(
        'PARSE_TOO_SLOW',
        'This PDF takes too long to read. Try saving it again from its original app, or split it.',
      );
    }
  };
}
/** Below this many characters per page on average, a PDF has no real text layer. */
const MIN_CHARS_PER_PAGE = 20;
/** A line this much larger than the body text may be a heading. */
const HEADING_SIZE_RATIO = 1.15;
const MAX_HEADING_LENGTH = 120;

type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

interface Line {
  text: string;
  size: number;
}

interface TextItemLike {
  str?: string;
  hasEOL?: boolean;
  height?: number;
  transform?: number[];
}

/** pdf.js reports problems by exception name. */
export function pdfLoadError(error: unknown): ParseError {
  const name = (error as { name?: unknown } | null)?.name;
  if (name === 'PasswordException') {
    return new ParseError(
      'PDF_PASSWORD',
      'This PDF is password-protected. Remove the password and upload it again.',
    );
  }
  return new ParseError('PDF_UNREADABLE', "This PDF can't be read (it may be damaged).");
}

/** Groups a page's text items into lines, each with its font size. */
function pageLines(items: TextItemLike[]): Line[] {
  const lines: Line[] = [];
  let current: Line & { y: number | null } = { text: '', size: 0, y: null };
  const flush = () => {
    const text = cleanText(current.text)
      .replace(/[ \t]+/g, ' ')
      .trim();
    if (text) lines.push({ text, size: current.size });
    current = { text: '', size: 0, y: null };
  };
  for (const item of items) {
    const str = item.str ?? '';
    const y = item.transform?.[5] ?? null;
    const size = item.height ?? Math.abs(item.transform?.[3] ?? 0);
    if (str) {
      // A new baseline starts a new line, even without an end-of-line marker.
      if (current.y !== null && y !== null && Math.abs(y - current.y) > Math.max(size, 1) / 2) {
        flush();
      }
      current.text += str;
      current.size = Math.max(current.size, size);
      current.y ??= y;
    }
    if (item.hasEOL) flush();
  }
  flush();
  return lines;
}

/** The font size most of the text is set in (weighted by characters). */
function bodySize(pages: Line[][]): number {
  const chars = new Map<number, number>();
  for (const line of pages.flat()) {
    const size = Math.round(line.size * 2) / 2;
    chars.set(size, (chars.get(size) ?? 0) + line.text.length);
  }
  let best = 0;
  let bestCount = -1;
  for (const [size, count] of chars) {
    if (count > bestCount) [best, bestCount] = [size, count];
  }
  return best;
}

function isHeading(line: Line, body: number): boolean {
  return (
    body > 0 &&
    line.size >= body * HEADING_SIZE_RATIO &&
    line.text.length <= MAX_HEADING_LENGTH &&
    /\p{L}/u.test(line.text)
  );
}

async function hasImages(checkTime: () => void, pdf: PdfDocument): Promise<boolean> {
  const { OPS } = await getResolvedPDFJS();
  const imageOps = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject]);
  for (let number = 1; number <= pdf.numPages; number++) {
    checkTime();
    const page = await pdf.getPage(number);
    const operators = await page.getOperatorList();
    if (operators.fnArray.some((op) => imageOps.has(op))) return true;
  }
  return false;
}

/**
 * PDFs through unpdf (pdf.js): text line by line, pages joined by a blank line with each page's
 * range recorded. PDFs carry no heading markup, so a short line set clearly larger than the
 * body text counts as a heading; the larger the size, the higher the level.
 */
export async function parsePdf(
  bytes: Uint8Array,
  options: PdfParseOptions = {},
): Promise<ParsedDocument> {
  const checkTime = deadline(options);
  let pdf: PdfDocument;
  try {
    // pdf.js may take over the buffer, so it gets a copy.
    pdf = await getDocumentProxy(new Uint8Array(bytes));
  } catch (error) {
    throw pdfLoadError(error);
  }
  try {
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new ParseError(
        'TOO_MANY_PAGES',
        `This PDF has more than ${MAX_PDF_PAGES.toLocaleString('en')} pages. Split it into smaller documents.`,
      );
    }

    const pages: Line[][] = [];
    let total = 0;
    for (let number = 1; number <= pdf.numPages; number++) {
      checkTime();
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const lines = pageLines(content.items as TextItemLike[]);
      total += lines.reduce((sum, line) => sum + line.text.length, 0);
      if (total > MAX_EXTRACTED_CHARS) throw tooMuchText();
      pages.push(lines);
    }

    if (
      pdf.numPages > 0 &&
      total / pdf.numPages < MIN_CHARS_PER_PAGE &&
      (await hasImages(checkTime, pdf))
    ) {
      throw new ParseError(
        'SCANNED_PDF',
        "This PDF has no text layer (it looks scanned). Scanned documents aren't supported yet.",
      );
    }

    return assemble(pages);
  } finally {
    await pdf.loadingTask.destroy();
  }
}

function assemble(pages: Line[][]): ParsedDocument {
  const body = bodySize(pages);
  const headingSizes = [
    ...new Set(
      pages
        .flat()
        .filter((line) => isHeading(line, body))
        .map((line) => line.size),
    ),
  ].sort((a, b) => b - a);

  let text = '';
  const parsedPages: ParsedPage[] = [];
  const headings: ParsedHeading[] = [];
  pages.forEach((lines, index) => {
    if (text.length > 0 && lines.length > 0) text += '\n\n';
    const start = text.length;
    lines.forEach((line, i) => {
      if (i > 0) text += '\n';
      if (isHeading(line, body)) {
        const level = Math.min(headingSizes.indexOf(line.size) + 1, 6);
        headings.push({ level, title: line.text, start: text.length });
      }
      text += line.text;
    });
    parsedPages.push({ number: index + 1, start, end: text.length });
  });
  return { text, pages: parsedPages, headings };
}
