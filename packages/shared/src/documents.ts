import { z } from 'zod';

/**
 * Files that can be uploaded, by extension, with the MIME types a browser may report for
 * them. The extension and the type must agree; the worker also checks the file's first bytes
 * before parsing it.
 */
export const UPLOAD_FILE_TYPES = {
  pdf: ['application/pdf'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  md: ['text/markdown', 'text/x-markdown', 'text/plain'],
  txt: ['text/plain'],
} as const satisfies Record<string, readonly string[]>;

export type UploadFileType = keyof typeof UPLOAD_FILE_TYPES;

export const UPLOAD_ACCEPT = Object.keys(UPLOAD_FILE_TYPES)
  .map((extension) => `.${extension}`)
  .join(',');

/** Largest file a user can upload. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Lowercase hex SHA-256, e.g. of an uploaded file. */
export const sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/, 'Expected a SHA-256 hex digest');

/** The upload type of a file name and MIME type, or null when they are not allowed together. */
export function uploadFileType(fileName: string, mimeType: string): UploadFileType | null {
  const extension = /\.([A-Za-z0-9]+)$/.exec(fileName)?.[1]?.toLowerCase();
  if (!extension || !(extension in UPLOAD_FILE_TYPES)) return null;
  const type = extension as UploadFileType;
  const allowed: readonly string[] = UPLOAD_FILE_TYPES[type];
  // Browsers may add parameters, e.g. "text/plain; charset=utf-8".
  const baseType = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  return allowed.includes(baseType) ? type : null;
}

/**
 * The MIME type to upload a file with. Browsers often report none for Markdown (an empty
 * `File.type`); then the extension's usual type is used.
 */
export function uploadMimeType(fileName: string, browserType: string): string {
  if (browserType) return browserType;
  const extension = /\.([A-Za-z0-9]+)$/.exec(fileName)?.[1]?.toLowerCase() ?? '';
  return extension in UPLOAD_FILE_TYPES
    ? UPLOAD_FILE_TYPES[extension as UploadFileType][0]
    : 'application/octet-stream';
}

/** The title a document gets when none is given: its file name without the extension. */
export function titleFromFileName(fileName: string): string {
  return fileName.replace(/\.[A-Za-z0-9]+$/, '').trim() || fileName;
}
