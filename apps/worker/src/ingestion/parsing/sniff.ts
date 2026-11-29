import type { UploadFileType } from '@evidence/shared';
import { ParseError } from './parse-error.js';

const PDF_MAGIC = '%PDF-';
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

function mismatch(): ParseError {
  return new ParseError(
    'CONTENT_MISMATCH',
    "The file's content doesn't match its type. Check the file and upload it again.",
  );
}

/**
 * Decodes a text file as UTF-8 (a byte-order mark is dropped). Invalid UTF-8 or NUL bytes mean
 * a binary file with a text extension.
 */
export function decodeText(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw mismatch();
  }
  if (text.includes('\0')) throw mismatch();
  return text;
}

/** Checks the first bytes match the declared type before any parser sees the file. */
export function assertContentMatches(type: UploadFileType, bytes: Uint8Array): void {
  if (type === 'pdf') {
    // The header may follow a little junk; pdf.js allows the first 1 KB.
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
    if (!head.includes(PDF_MAGIC)) throw mismatch();
  } else if (type === 'docx') {
    if (!ZIP_MAGIC.every((byte, i) => bytes[i] === byte)) throw mismatch();
  }
  // Text files are checked when decoded (decodeText).
}
