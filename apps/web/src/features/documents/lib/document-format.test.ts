import { describe, expect, it } from 'vitest';
import { fileType, formatSize } from './document-format';

describe('fileType', () => {
  it('is the extension in capitals, or empty', () => {
    expect(fileType('Handbook.docx')).toBe('DOCX');
    expect(fileType('README')).toBe('');
  });
});

describe('formatSize', () => {
  it('uses bytes, KB or MB', () => {
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(20_480)).toBe('20 KB');
    expect(formatSize(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});
