import { inflateRawSync } from 'node:zlib';
import { ParseError } from './parse-error.js';

// A .docx is a ZIP. mammoth unzips it whole in memory, so a small file that inflates to
// gigabytes (a zip bomb) would take the worker down. Before mammoth sees it, the archive is
// read here and every entry is inflated with a hard cap on its output, so neither the sizes
// the archive declares nor what it really holds can exceed the limits.

/** Most bytes a Word document may inflate to, all entries together. */
export const MAX_DOCX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
export const MAX_DOCX_ENTRIES = 10_000;

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_FILE_HEADER = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;

function tooLarge(): ParseError {
  return new ParseError(
    'DOCX_TOO_LARGE',
    'This Word document expands to too much data to index. Split it into smaller documents.',
  );
}

function unreadable(): ParseError {
  return new ParseError(
    'DOCX_UNREADABLE',
    "This Word document can't be read (it may be damaged or not a .docx file).",
  );
}

/** Offset of the end-of-central-directory record (it ends the file, after a comment ≤ 64 KB). */
function findEnd(view: DataView): number {
  const last = view.byteLength - 22;
  for (let offset = last; offset >= Math.max(0, last - 0xffff); offset--) {
    if (view.getUint32(offset, true) === END_OF_CENTRAL_DIRECTORY) return offset;
  }
  throw unreadable();
}

/**
 * Throws ParseError unless the archive is a plain ZIP (no ZIP64) of at most MAX_DOCX_ENTRIES
 * entries that really inflate to at most MAX_DOCX_UNCOMPRESSED_BYTES in total (smaller limits
 * in tests).
 */
export function assertDocxWithinLimits(
  bytes: Uint8Array,
  limits = { maxBytes: MAX_DOCX_UNCOMPRESSED_BYTES, maxEntries: MAX_DOCX_ENTRIES },
): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.byteLength < 22) throw unreadable();
  const end = findEnd(view);
  const entries = view.getUint16(end + 10, true);
  const directoryOffset = view.getUint32(end + 16, true);
  // ZIP64 marks its sizes with all-ones; Word never writes it for documents this small.
  if (entries === 0xffff || directoryOffset === 0xffffffff) throw tooLarge();
  if (entries > limits.maxEntries) throw tooLarge();

  let remaining = limits.maxBytes;
  let offset = directoryOffset;
  try {
    for (let i = 0; i < entries; i++) {
      if (view.getUint32(offset, true) !== CENTRAL_FILE_HEADER) throw unreadable();
      const method = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const declaredSize = view.getUint32(offset + 24, true);
      const local = view.getUint32(offset + 42, true);
      offset +=
        46 +
        view.getUint16(offset + 28, true) +
        view.getUint16(offset + 30, true) +
        view.getUint16(offset + 32, true);

      if (declaredSize > remaining) throw tooLarge();
      if (view.getUint32(local, true) !== LOCAL_FILE_HEADER) throw unreadable();
      const start =
        local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = bytes.subarray(start, start + compressedSize);
      let size: number;
      if (method === STORED) size = data.byteLength;
      else if (method === DEFLATED) {
        // One byte over the budget is enough to know it doesn't fit.
        size = inflateRawSync(data, { maxOutputLength: remaining + 1 }).byteLength;
      } else throw unreadable();
      if (size > remaining) throw tooLarge();
      remaining -= size;
    }
  } catch (error) {
    if (error instanceof ParseError) throw error;
    // zlib's error when the output passes maxOutputLength.
    if ((error as { code?: unknown }).code === 'ERR_BUFFER_TOO_LARGE') throw tooLarge();
    throw unreadable();
  }
}
