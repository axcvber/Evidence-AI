export type ParseErrorCode =
  | 'CONTENT_MISMATCH'
  | 'UNSUPPORTED_TYPE'
  | 'NO_TEXT'
  | 'SCANNED_PDF'
  | 'PDF_PASSWORD'
  | 'PDF_UNREADABLE'
  | 'TOO_MANY_PAGES'
  | 'DOCX_UNREADABLE'
  | 'DOCX_TOO_LARGE'
  | 'PARSE_TOO_SLOW'
  | 'TOO_MUCH_TEXT';

/**
 * The file can't be turned into text, and trying again won't change that. The message is
 * shown to the user on the failed document, so it must be safe and say what to do.
 */
export class ParseError extends Error {
  override readonly name = 'ParseError';

  constructor(
    readonly code: ParseErrorCode,
    message: string,
  ) {
    super(message);
  }
}
