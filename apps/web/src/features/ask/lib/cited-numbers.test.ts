import { describe, expect, it } from 'vitest';
import { citedNumbers } from './cited-numbers';

describe('citedNumbers', () => {
  it('collects single and grouped markers once each', () => {
    expect(citedNumbers('Leave is 16 weeks [2]. It can be split [2, 3].')).toEqual(new Set([2, 3]));
  });

  it('is empty for text without markers', () => {
    expect(citedNumbers('No sources here.').size).toBe(0);
  });
});
