import { describe, expect, it } from 'vitest';
import { blankPdf, docxWith, pdfWith, scannedPdf } from '../../../test/support/fixtures.js';
import { htmlToDocument } from './docx.js';
import { parseMarkdown, plainHeading } from './markdown.js';
import { parseFile } from './parse.js';
import { ParseError } from './parse-error.js';
import { MAX_EXTRACTED_CHARS, ParsedDocument } from './parsed-document.js';
import { parsePdf, pdfLoadError } from './pdf.js';

const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const utf8 = (text: string) => new TextEncoder().encode(text);

function parse(fileName: string, mimeType: string, bytes: Uint8Array) {
  return parseFile({ fileName, mimeType, bytes });
}

async function parseError(promise: Promise<unknown>): Promise<ParseError> {
  const error: unknown = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ParseError);
  return error as ParseError;
}

/** Every heading's offset must point at its title in the text. */
function expectHeadingsAligned(doc: ParsedDocument) {
  for (const heading of doc.headings) {
    expect(doc.text.slice(heading.start)).toContain(heading.title);
    expect(doc.text.indexOf(heading.title, heading.start) - heading.start).toBeLessThan(8);
  }
}

describe('PDF', () => {
  it('extracts the text of each page with its range', async () => {
    const bytes = await pdfWith([
      [{ text: 'Everyone gets 25 days of leave per year.' }, { text: 'Ask your manager first.' }],
      [{ text: 'Unused days expire in March.' }],
    ]);
    const doc = await parse('policy.pdf', PDF, bytes);

    expect(doc.text).toBe(
      'Everyone gets 25 days of leave per year.\nAsk your manager first.\n\nUnused days expire in March.',
    );
    expect(doc.pages).toHaveLength(2);
    const [first, second] = doc.pages ?? [];
    expect(doc.text.slice(first?.start, first?.end)).toBe(
      'Everyone gets 25 days of leave per year.\nAsk your manager first.',
    );
    expect(doc.text.slice(second?.start, second?.end)).toBe('Unused days expire in March.');
  });

  it('treats short lines set larger than the body as headings, larger first', async () => {
    const bytes = await pdfWith([
      [
        { text: 'Leave policy', size: 24 },
        { text: 'Everyone gets 25 days of leave per year, counted from January.' },
        { text: 'Carry over', size: 16 },
        { text: 'Up to five unused days carry over to the next year, no more.' },
      ],
      [{ text: 'Sick leave', size: 16 }, { text: 'Sick days do not count as leave days at all.' }],
    ]);
    const doc = await parse('policy.pdf', PDF, bytes);

    expect(doc.headings.map(({ level, title }) => ({ level, title }))).toEqual([
      { level: 1, title: 'Leave policy' },
      { level: 2, title: 'Carry over' },
      { level: 2, title: 'Sick leave' },
    ]);
    expectHeadingsAligned(doc);
    const sick = doc.headings[2];
    expect(sick && sick.start >= (doc.pages?.[1]?.start ?? Infinity)).toBe(true);
  });

  it('refuses a scanned PDF (images, no text)', async () => {
    const error = await parseError(parse('scan.pdf', PDF, await scannedPdf()));
    expect(error.code).toBe('SCANNED_PDF');
    expect(error.message).toMatch(/looks scanned/);
  });

  it('refuses a PDF with no text at all', async () => {
    const error = await parseError(parse('blank.pdf', PDF, await blankPdf()));
    expect(error.code).toBe('NO_TEXT');
  });

  it('refuses a damaged PDF', async () => {
    const error = await parseError(parse('broken.pdf', PDF, utf8('%PDF-1.7\nnot really a pdf')));
    expect(error.code).toBe('PDF_UNREADABLE');
  });

  it('explains a password-protected PDF', () => {
    expect(pdfLoadError({ name: 'PasswordException' }).code).toBe('PDF_PASSWORD');
    expect(pdfLoadError(new Error('boom')).code).toBe('PDF_UNREADABLE');
  });
});

describe('Word (.docx)', () => {
  it('keeps heading levels and turns paragraphs, lists and tables into text', async () => {
    const bytes = await docxWith([
      { heading: 1, text: 'Leave policy' },
      { paragraph: 'Everyone gets 25 days & more <really>.' },
      { heading: 2, text: 'Carry over' },
      { bullet: 'First item' },
      { bullet: 'Second item' },
      { table: [['Role', 'Days']] },
    ]);
    const doc = await parse('policy.docx', DOCX, bytes);

    expect(doc.text).toBe(
      'Leave policy\n\nEveryone gets 25 days & more <really>.\n\nCarry over\n\nFirst item\n\nSecond item\n\nRole\n\nDays',
    );
    expect(doc.headings).toEqual([
      { level: 1, title: 'Leave policy', start: 0 },
      { level: 2, title: 'Carry over', start: doc.text.indexOf('Carry over') },
    ]);
    expect(doc.pages).toBeNull();
  });

  it('decodes numeric entities and line breaks', () => {
    expect(htmlToDocument('<p>caf&#233; &#x2013; ok<br />next</p>').text).toBe('café – ok\nnext');
  });

  it('refuses a zip that is not a Word document', async () => {
    const error = await parseError(parse('fake.docx', DOCX, utf8('PK\u0003\u0004garbage')));
    expect(error.code).toBe('DOCX_UNREADABLE');
  });
});

describe('Markdown', () => {
  it('finds ATX and setext headings at their offsets', () => {
    const source = [
      '# Handbook',
      '',
      'Welcome.',
      '',
      'Leave',
      '=====',
      '',
      '## Carry over ##',
      'Five days.',
      '',
      'Sick leave',
      '----------',
    ].join('\n');
    const doc = parseMarkdown(source);

    expect(doc.text).toBe(source);
    expect(doc.headings).toEqual([
      { level: 1, title: 'Handbook', start: 0 },
      { level: 1, title: 'Leave', start: source.indexOf('Leave\n') },
      { level: 2, title: 'Carry over', start: source.indexOf('## Carry') },
      { level: 2, title: 'Sick leave', start: source.indexOf('Sick leave') },
    ]);
  });

  it('keeps heading titles as plain text, without inline markdown or anchors', () => {
    expect(plainHeading('**Eligibility and Timing**')).toBe('Eligibility and Timing');
    expect(plainHeading('Relocating **to or from**')).toBe('Relocating to or from');
    expect(plainHeading('<i class="fas fa-rocket"></i> Security Vision')).toBe('Security Vision');
    expect(plainHeading('Traveling with 1Password{#travel-mode}')).toBe('Traveling with 1Password');
    expect(plainHeading('Example usage {#1password-example-usage}')).toBe('Example usage');
    expect(plainHeading('Using `pass` with [the CLI](/cli) and _care_')).toBe(
      'Using pass with the CLI and care',
    );
    // Underscores and asterisks inside words stay.
    expect(plainHeading('snake_case_name and 2*3*4')).toBe('snake_case_name and 2*3*4');
    expect(plainHeading('**')).toBe('**');

    const doc = parseMarkdown('## **Medical Coverage**\n\nText.');
    expect(doc.text).toBe('## **Medical Coverage**\n\nText.');
    expect(doc.headings).toEqual([{ level: 2, title: 'Medical Coverage', start: 0 }]);
  });

  it('ignores headings inside fenced code', () => {
    const doc = parseMarkdown('# Real\n\n```sh\n# a comment\n```\n\n~~~\n# also code\n~~~\n');
    expect(doc.headings.map((h) => h.title)).toEqual(['Real']);
  });

  it('does not take a horizontal rule after a blank line as a heading', () => {
    expect(parseMarkdown('Intro\n\n---\n\nMore').headings).toEqual([]);
  });
});

describe('plain text and shared rules', () => {
  it('normalizes line endings', async () => {
    const doc = await parse('notes.txt', 'text/plain', utf8('one\r\ntwo\rthree'));
    expect(doc).toEqual({ text: 'one\ntwo\nthree', pages: null, headings: [] });
  });

  it('refuses an empty file', async () => {
    const error = await parseError(parse('empty.txt', 'text/plain', utf8(' \n\t ')));
    expect(error.code).toBe('NO_TEXT');
  });

  it('refuses too much text', async () => {
    const error = await parseError(
      parse('huge.txt', 'text/plain', utf8('a'.repeat(MAX_EXTRACTED_CHARS + 1))),
    );
    expect(error.code).toBe('TOO_MUCH_TEXT');
    // Markdown too, checked before the Markdown parser builds a tree of it.
    const markdown = await parseError(
      parse('huge.md', 'text/markdown', utf8(`# Title\n\n${'a'.repeat(MAX_EXTRACTED_CHARS)}`)),
    );
    expect(markdown.code).toBe('TOO_MUCH_TEXT');
  });

  it('stops reading a PDF that takes longer than its time budget', async () => {
    const bytes = await pdfWith([[{ text: 'Page one.' }], [{ text: 'Page two.' }]]);
    // Each look at the clock moves it on by 40 s; the budget is 60 s.
    let clock = 0;
    const now = () => (clock += 40_000);
    const error = await parseError(parsePdf(bytes, { now }));
    expect(error.code).toBe('PARSE_TOO_SLOW');
    // Within the budget the same file parses.
    expect((await parsePdf(bytes)).text).toContain('Page two.');
  });
});

describe('content checks', () => {
  it('refuses a PDF named .docx', async () => {
    const bytes = await pdfWith([[{ text: 'Hello' }]]);
    const error = await parseError(parse('report.docx', DOCX, bytes));
    expect(error.code).toBe('CONTENT_MISMATCH');
  });

  it('refuses a Word file named .pdf', async () => {
    const bytes = await docxWith([{ paragraph: 'Hello' }]);
    const error = await parseError(parse('report.pdf', PDF, bytes));
    expect(error.code).toBe('CONTENT_MISMATCH');
  });

  it('refuses binary data named .txt', async () => {
    const error = await parseError(parse('data.txt', 'text/plain', new Uint8Array([0, 1, 2, 255])));
    expect(error.code).toBe('CONTENT_MISMATCH');
  });

  it('refuses a type that cannot be indexed', async () => {
    const error = await parseError(parse('tool.exe', 'application/x-msdownload', utf8('MZ')));
    expect(error.code).toBe('UNSUPPORTED_TYPE');
  });
});
