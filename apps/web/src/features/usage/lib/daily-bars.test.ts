import { describe, expect, it } from 'vitest';
import { barAt, dailyBars } from './daily-bars';

const box = { width: 300, height: 110, pad: 10 };

describe('dailyBars', () => {
  it('scales to the busiest day, from the baseline up', () => {
    const bars = dailyBars(
      [
        { date: '2026-12-01', costUsd: 0.5 },
        { date: '2026-12-02', costUsd: 1 },
        { date: '2026-12-03', costUsd: 0 },
      ],
      box,
    );
    expect(bars.map((b) => b.height)).toEqual([50, 100, 0]);
    expect(bars.map((b) => b.y + b.height)).toEqual([100, 100, 100]);
    expect(bars[1]).toMatchObject({ x: 101, width: 98 });
  });

  it('keeps a tiny day visible and handles a month without spend', () => {
    const bars = dailyBars(
      [
        { date: '2026-12-01', costUsd: 0.0001 },
        { date: '2026-12-02', costUsd: 10 },
      ],
      box,
    );
    expect(bars[0]?.height).toBe(2);
    expect(dailyBars([{ date: '2026-12-01', costUsd: 0 }], box)[0]?.height).toBe(0);
    expect(dailyBars([], box)).toEqual([]);
  });
});

describe('barAt', () => {
  it('finds the bar under the pointer', () => {
    const bars = dailyBars(
      Array.from({ length: 3 }, (_, i) => ({ date: `2026-12-0${String(i + 1)}`, costUsd: 1 })),
      box,
    );
    expect(barAt(bars, 0, 300)).toBe(0);
    expect(barAt(bars, 150, 300)).toBe(1);
    expect(barAt(bars, 300, 300)).toBe(2);
    expect(barAt(bars, -1, 300)).toBeNull();
  });
});
