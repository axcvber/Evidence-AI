import { deflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { docxWith } from '../../../test/support/fixtures.js';
import { parseFile } from './parse.js';
import { ParseError } from './parse-error.js';
import { assertDocxWithinLimits, MAX_DOCX_UNCOMPRESSED_BYTES } from './zip-limits.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

interface Entry {
  name: string;
  content: Uint8Array;
  /** What the central directory claims; defaults to the real size. */
  declaredSize?: number;
}

/** A minimal deflated ZIP, written by hand so a test can make it lie about its sizes. */
function zipOf(entries: Entry[], { zip64 = false } = {}): Uint8Array {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const data = deflateRawSync(entry.content);
    const size = entry.declaredSize ?? entry.content.byteLength;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.byteLength, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.byteLength, 26);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(8, 10);
    header.writeUInt32LE(data.byteLength, 20);
    header.writeUInt32LE(size, 24);
    header.writeUInt16LE(name.byteLength, 28);
    header.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    central.push(header, name);
    offset += local.byteLength + name.byteLength + data.byteLength;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(zip64 ? 0xffff : entries.length, 8);
  end.writeUInt16LE(zip64 ? 0xffff : entries.length, 10);
  end.writeUInt32LE(directory.byteLength, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

function codeOf(run: () => void): string | undefined {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ParseError);
    return (error as ParseError).code;
  }
  return undefined;
}

const zeros = (bytes: number) => new Uint8Array(bytes);

describe('Word document size limits', () => {
  it('accepts a real Word document', () => {
    expect(codeOf(() => assertDocxWithinLimits(docxBytes))).toBeUndefined();
  });

  it('refuses an archive that declares more than the limit, before inflating anything', () => {
    const bomb = zipOf([
      {
        name: 'word/document.xml',
        content: zeros(10),
        declaredSize: MAX_DOCX_UNCOMPRESSED_BYTES + 1,
      },
    ]);
    expect(codeOf(() => assertDocxWithinLimits(bomb))).toBe('DOCX_TOO_LARGE');
  });

  it('refuses an archive that lies about its sizes once it inflates past the limit', () => {
    const limits = { maxBytes: 1024 * 1024, maxEntries: 10 };
    const liar = zipOf([
      { name: 'word/document.xml', content: zeros(2 * 1024 * 1024), declaredSize: 100 },
    ]);
    expect(codeOf(() => assertDocxWithinLimits(liar, limits))).toBe('DOCX_TOO_LARGE');
    // The same total spread over entries counts too.
    const spread = zipOf([
      { name: 'a.xml', content: zeros(600 * 1024) },
      { name: 'b.xml', content: zeros(600 * 1024) },
    ]);
    expect(codeOf(() => assertDocxWithinLimits(spread, limits))).toBe('DOCX_TOO_LARGE');
  });

  it('refuses too many entries and ZIP64 archives', () => {
    const many = zipOf(
      Array.from({ length: 11 }, (_, i) => ({ name: `${String(i)}.xml`, content: zeros(1) })),
    );
    expect(codeOf(() => assertDocxWithinLimits(many, { maxBytes: 1024, maxEntries: 10 }))).toBe(
      'DOCX_TOO_LARGE',
    );
    expect(codeOf(() => assertDocxWithinLimits(zipOf([], { zip64: true })))).toBe('DOCX_TOO_LARGE');
  });

  it('calls a damaged archive unreadable', () => {
    const archive = zipOf([{ name: 'word/document.xml', content: zeros(100) }]);
    // Point the central directory somewhere else.
    const broken = archive.slice();
    broken[broken.byteLength - 6] = 0x01;
    expect(codeOf(() => assertDocxWithinLimits(broken))).toBe('DOCX_UNREADABLE');
    expect(codeOf(() => assertDocxWithinLimits(new Uint8Array(10)))).toBe('DOCX_UNREADABLE');
  });

  it('stops parseFile before mammoth reads the document', async () => {
    const bomb = zipOf([
      {
        name: 'word/document.xml',
        content: zeros(10),
        declaredSize: MAX_DOCX_UNCOMPRESSED_BYTES + 1,
      },
    ]);
    const error: unknown = await parseFile({
      fileName: 'bomb.docx',
      mimeType: DOCX,
      bytes: bomb,
    }).catch((e: unknown) => e);
    expect((error as ParseError).code).toBe('DOCX_TOO_LARGE');
  });
});

let docxBytes: Uint8Array;
beforeAll(async () => {
  docxBytes = await docxWith([{ paragraph: 'Hello' }]);
});
