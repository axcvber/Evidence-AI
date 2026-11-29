import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow } from 'docx';
import { PDFDocument, StandardFonts } from 'pdf-lib';

// Files for parser tests, built in code so each test shows exactly what its file contains.

export interface PdfLine {
  text: string;
  size?: number;
}

/** A PDF with one array of lines per page (body text is 11pt). */
export async function pdfWith(pages: PdfLine[][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([600, 800]);
    let y = 750;
    for (const line of lines) {
      const size = line.size ?? 11;
      page.drawText(line.text, { x: 50, y, size, font });
      y -= size * 1.6;
    }
  }
  return doc.save();
}

// A 1x1 PNG, enough for pdf.js to see an image on the page.
const PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

/** A "scanned" PDF: every page is an image, with no text layer. */
export async function scannedPdf(pageCount = 2): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const image = await doc.embedPng(PIXEL_PNG);
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([600, 800]).drawImage(image, { x: 0, y: 0, width: 600, height: 800 });
  }
  return doc.save();
}

/** A PDF whose pages have neither text nor images. */
export async function blankPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([600, 800]);
  return doc.save();
}

export type DocxBlock =
  | { heading: 1 | 2 | 3; text: string }
  | { paragraph: string }
  | { bullet: string }
  | { table: string[][] };

const HEADINGS = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
};

export async function docxWith(blocks: DocxBlock[]): Promise<Uint8Array> {
  const children = blocks.map((block) => {
    if ('heading' in block)
      return new Paragraph({ text: block.text, heading: HEADINGS[block.heading] });
    if ('bullet' in block) return new Paragraph({ text: block.bullet, bullet: { level: 0 } });
    if ('table' in block) {
      return new Table({
        rows: block.table.map(
          (row) =>
            new TableRow({
              children: row.map((cell) => new TableCell({ children: [new Paragraph(cell)] })),
            }),
        ),
      });
    }
    return new Paragraph(block.paragraph);
  });
  return new Uint8Array(await Packer.toBuffer(new Document({ sections: [{ children }] })));
}
