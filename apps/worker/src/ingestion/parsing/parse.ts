import { UploadFileType, uploadFileType } from '@evidence/shared';
import { parseDocx } from './docx.js';
import { parseMarkdown } from './markdown.js';
import { ParseError } from './parse-error.js';
import { MAX_EXTRACTED_CHARS, ParsedDocument, tooMuchText } from './parsed-document.js';
import { parsePdf } from './pdf.js';
import { assertContentMatches, decodeText } from './sniff.js';
import { parseText } from './text.js';

export interface StoredFile {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
}

/** Decoded text, refused before parsing when it is already over the limit. */
function boundedText(bytes: Uint8Array): string {
  const text = decodeText(bytes);
  if (text.length > MAX_EXTRACTED_CHARS) throw tooMuchText();
  return text;
}

async function parseByType(type: UploadFileType, bytes: Uint8Array): Promise<ParsedDocument> {
  switch (type) {
    case 'pdf':
      return parsePdf(bytes);
    case 'docx':
      return parseDocx(bytes);
    case 'md':
      return parseMarkdown(boundedText(bytes));
    case 'txt':
      return parseText(boundedText(bytes));
  }
}

/**
 * Extracts the text and structure of an uploaded file. Throws ParseError, with a message for
 * the user, when the file can't produce usable text; retrying won't help then.
 */
export async function parseFile(file: StoredFile): Promise<ParsedDocument> {
  const type = uploadFileType(file.fileName, file.mimeType);
  if (!type) {
    throw new ParseError('UNSUPPORTED_TYPE', "This file type can't be indexed.");
  }
  assertContentMatches(type, file.bytes);
  const parsed = await parseByType(type, file.bytes);
  if (!parsed.text.trim()) {
    throw new ParseError('NO_TEXT', 'No text was found in this file.');
  }
  if (parsed.text.length > MAX_EXTRACTED_CHARS) throw tooMuchText();
  return parsed;
}
