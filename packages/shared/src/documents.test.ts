import { describe, expect, it } from 'vitest';
import { titleFromFileName, UPLOAD_ACCEPT, uploadFileType, uploadMimeType } from './documents.js';
import { ingestDocumentJobSchema } from './jobs.js';

describe('uploadFileType', () => {
  it.each([
    ['report.pdf', 'application/pdf', 'pdf'],
    [
      'Plan.DOCX',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'docx',
    ],
    ['notes.md', 'text/markdown', 'md'],
    ['notes.md', 'text/plain', 'md'],
    ['notes.txt', 'text/plain; charset=utf-8', 'txt'],
  ])('accepts %s as %s', (fileName, mimeType, expected) => {
    expect(uploadFileType(fileName, mimeType)).toBe(expected);
  });

  it.each([
    ['tool.exe', 'application/x-msdownload'],
    ['report.pdf', 'text/plain'],
    ['page.html', 'text/html'],
    ['notes.txt', 'text/markdown'],
    ['no-extension', 'text/plain'],
    ['archive.pdf.zip', 'application/pdf'],
  ])('rejects %s sent as %s', (fileName, mimeType) => {
    expect(uploadFileType(fileName, mimeType)).toBeNull();
  });

  it('lists every type for file pickers', () => {
    expect(UPLOAD_ACCEPT).toBe('.pdf,.docx,.md,.txt');
  });
});

describe('uploadMimeType', () => {
  it("keeps the browser's type", () => {
    expect(uploadMimeType('notes.md', 'text/plain')).toBe('text/plain');
  });

  it('falls back to the extension when the browser reports none', () => {
    expect(uploadMimeType('notes.md', '')).toBe('text/markdown');
    expect(uploadMimeType('tool.exe', '')).toBe('application/octet-stream');
  });
});

describe('titleFromFileName', () => {
  it('drops the extension', () => {
    expect(titleFromFileName('Employee handbook 2026.pdf')).toBe('Employee handbook 2026');
  });

  it('keeps a name that is only an extension', () => {
    expect(titleFromFileName('.md')).toBe('.md');
  });
});

describe('ingestDocumentJobSchema', () => {
  const ids = {
    tenantId: '00000000-0000-4000-8000-00000000000a',
    documentId: '00000000-0000-4000-8000-00000000000b',
    versionId: '00000000-0000-4000-8000-00000000000c',
  };

  it('accepts a job for one version of one document', () => {
    expect(ingestDocumentJobSchema.parse(ids)).toEqual(ids);
  });

  it('refuses a job without a tenant', () => {
    const { tenantId: _, ...withoutTenant } = ids;
    expect(ingestDocumentJobSchema.safeParse(withoutTenant).success).toBe(false);
  });
});
