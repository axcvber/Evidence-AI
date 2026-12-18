import { describe, expect, it } from 'vitest';
import {
  previousUsageMonths,
  usageCategory,
  usageLevel,
  usageMonthOf,
  usageMonthRange,
  usageMonthSchema,
} from './usage.js';

describe('usageLevel', () => {
  it('warns from 80% and is exceeded at the limit', () => {
    expect(usageLevel(5, null)).toBe('unlimited');
    expect(usageLevel(7.99, 10)).toBe('ok');
    expect(usageLevel(8, 10)).toBe('warning');
    expect(usageLevel(10, 10)).toBe('exceeded');
    expect(usageLevel(0, 0)).toBe('exceeded');
  });
});

describe('usage months', () => {
  it('parses months and their UTC range', () => {
    expect(usageMonthSchema.safeParse('2026-12').success).toBe(true);
    expect(usageMonthSchema.safeParse('2026-13').success).toBe(false);
    expect(usageMonthSchema.safeParse('2026-1').success).toBe(false);
    expect(usageMonthRange('2026-12')).toEqual({
      from: new Date('2026-12-01T00:00:00Z'),
      to: new Date('2027-01-01T00:00:00Z'),
    });
    expect(usageMonthOf(new Date('2026-12-31T23:59:59Z'))).toBe('2026-12');
  });

  it('lists earlier months across a year', () => {
    expect(previousUsageMonths('2026-02', 3)).toEqual(['2026-02', '2026-01', '2025-12']);
  });
});

describe('usageCategory', () => {
  it('groups operations the way the member limit counts them', () => {
    expect(usageCategory('chat.answer')).toBe('questions');
    expect(usageCategory('search.rerank')).toBe('questions');
    expect(usageCategory('ingest.embed')).toBe('indexing');
    expect(usageCategory('eval.judge')).toBe('evals');
    expect(usageCategory('something')).toBe('other');
  });
});
