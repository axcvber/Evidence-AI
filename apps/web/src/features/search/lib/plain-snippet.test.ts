import { describe, expect, it } from 'vitest';
import { plainSnippet } from './plain-snippet';

const marked = (result: { text: string; highlights: [number, number][] }) =>
  result.highlights.map(([start, end]) => result.text.slice(start, end));

describe('plainSnippet', () => {
  it('drops emphasis, headings and link targets, keeping highlights on the same words', () => {
    const text =
      '### Parental Leave **GitLab** offers [paid parental leave](/handbook/leave/#x) to all.';
    const at = (word: string) => {
      const start = text.indexOf(word);
      return [start, start + word.length] as [number, number];
    };
    const result = plainSnippet(text, [at('Parental'), at('GitLab'), at('parental')]);
    expect(result.text).toBe('Parental Leave GitLab offers paid parental leave to all.');
    expect(marked(result)).toEqual(['Parental', 'GitLab', 'parental']);
  });

  it('handles links cut off at the snippet edges and bare targets', () => {
    expect(plainSnippet('leave](/handbook/x) and more', []).text).toBe('leave and more');
    expect(plainSnippet('see (/handbook/total-rewards/) now', []).text).toBe('see  now');
    expect(plainSnippet('escaped \\* star and `code`', []).text).toBe('escaped  star and code');
  });

  it('keeps plain text as it is', () => {
    const text = 'Parental leave lasts sixteen weeks (in most countries).';
    expect(plainSnippet(text, [[0, 8]])).toEqual({ text, highlights: [[0, 8]] });
  });

  it('drops a highlight that falls entirely on removed markup', () => {
    const text = 'a **b** c';
    expect(plainSnippet(text, [[2, 4]]).highlights).toEqual([]);
  });
});
