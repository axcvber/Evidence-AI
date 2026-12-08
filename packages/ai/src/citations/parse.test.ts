import { describe, expect, it } from 'vitest';
import { parseCitations } from './parse.js';

/** Each sentence as its text and numbers, so failures read like the answer. */
function sentencesOf(answer: string) {
  return parseCitations(answer).sentences.map((s) => ({
    text: answer.slice(s.start, s.end),
    numbers: s.numbers,
  }));
}

describe('parseCitations', () => {
  it('finds the numbers each sentence cites, with its offsets in the answer', () => {
    expect(sentencesOf('Leave is 16 weeks [1]. It is paid [2][3].')).toEqual([
      { text: 'Leave is 16 weeks [1].', numbers: [1] },
      { text: 'It is paid [2][3].', numbers: [2, 3] },
    ]);
  });

  it('gives markers written after the full stop to the sentence before them', () => {
    expect(sentencesOf('Leave is 16 weeks. [2][8] You can split it [1].')).toEqual([
      { text: 'Leave is 16 weeks.', numbers: [2, 8] },
      { text: 'You can split it [1].', numbers: [1] },
    ]);
    // At the very end, too.
    expect(sentencesOf('It is paid. [4]')).toEqual([{ text: 'It is paid.', numbers: [4] }]);
  });

  it('reads markers written straight after the full stop, with no space', () => {
    // GPT-6.2 Sol writes them like this; the sentence segmenter used to split inside `[2]`.
    expect(
      sentencesOf(
        'There is no set annual limit, but you need a coverage plan.[2] Over 25 days you need permission.[2][5]',
      ),
    ).toEqual([
      { text: 'There is no set annual limit, but you need a coverage plan.', numbers: [2] },
      { text: 'Over 25 days you need permission.', numbers: [2, 5] },
    ]);
    expect(sentencesOf('Is it paid?[1] Yes![3] Fully.[1, 4]')).toEqual([
      { text: 'Is it paid?', numbers: [1] },
      { text: 'Yes!', numbers: [3] },
      { text: 'Fully.', numbers: [1, 4] },
    ]);
  });

  it('splits bullets and lines, and keeps uncited sentences', () => {
    expect(
      sentencesOf('Two options:\n- Take it at once [1]\n- Split it [2]\n\nWhich country?'),
    ).toEqual([
      { text: 'Two options:', numbers: [] },
      { text: '- Take it at once', numbers: [1] },
      { text: '- Split it', numbers: [2] },
      { text: 'Which country?', numbers: [] },
    ]);
  });

  it('keeps abbreviations inside one sentence', () => {
    expect(sentencesOf('See e.g. the U.K. policy for details [3].')).toEqual([
      { text: 'See e.g. the U.K. policy for details [3].', numbers: [3] },
    ]);
  });

  it('reads [1, 3], drops duplicates and ignores brackets in inline code', () => {
    expect(sentencesOf('Run `items[1]` then check it [1, 3] and again [1].')).toEqual([
      { text: 'Run `items[1]` then check it [1, 3] and again [1].', numbers: [1, 3] },
    ]);
  });

  it('keeps any number, valid or not: checking them against the sources comes later', () => {
    expect(sentencesOf('Odd claim [9].')).toEqual([{ text: 'Odd claim [9].', numbers: [9] }]);
  });

  it('returns nothing for an empty answer', () => {
    expect(parseCitations('  \n').sentences).toEqual([]);
  });
});
