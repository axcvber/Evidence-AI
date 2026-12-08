import { describe, expect, it } from 'vitest';
import { delta, formatDelta } from './metric-format';
import { nearestIndex, trendGeometry } from './trend';

const box = { width: 100, height: 40, pad: 4 };

describe('trendGeometry', () => {
  it('places runs left to right and scales values to the box', () => {
    const g = trendGeometry(
      [
        { id: 'a', value: 0 },
        { id: 'b', value: 0.5 },
        { id: 'c', value: 1 },
      ],
      box,
      { domain: [0, 1] },
    );
    expect(g.points.map((p) => [p.x, p.y])).toEqual([
      [4, 36],
      [50, 20],
      [96, 4],
    ]);
    expect(g.path).toBe('M4.0 36.0L50.0 20.0L96.0 4.0');
  });

  it('leaves a gap for a run without the metric', () => {
    const g = trendGeometry(
      [
        { id: 'a', value: 1 },
        { id: 'b', value: null },
        { id: 'c', value: 2 },
      ],
      box,
    );
    expect(g.points.map((p) => p.id)).toEqual(['a', 'c']);
    expect(g.path.match(/M/g)).toHaveLength(2);
  });

  it('widens a flat range so small noise does not look like a cliff', () => {
    const g = trendGeometry(
      [
        { id: 'a', value: 0.9 },
        { id: 'b', value: 0.91 },
      ],
      box,
      { minSpan: 0.2 },
    );
    expect(g.max - g.min).toBeCloseTo(0.2);
  });

  it('centres a single run, and draws nothing without values', () => {
    expect(trendGeometry([{ id: 'a', value: 3 }], box).points[0]).toMatchObject({ x: 50, y: 20 });
    expect(trendGeometry([{ id: 'a', value: null }], box).path).toBe('');
  });

  it('snaps the crosshair to the nearest point', () => {
    expect(nearestIndex([{ x: 4 }, { x: 50 }, { x: 96 }], 70)).toBe(1);
    expect(nearestIndex([{ x: 4 }, { x: 50 }, { x: 96 }], 80)).toBe(2);
  });
});

describe('deltas', () => {
  it('says whether a change is better, given which way is good', () => {
    expect(delta(0.8, 0.9, true)).toMatchObject({ direction: 'better' });
    expect(delta(1200, 1500, false)).toMatchObject({ direction: 'worse' });
    expect(delta(0.5, 0.5, true)).toMatchObject({ direction: 'same' });
    expect(delta(null, 0.5, true)).toBeNull();
  });

  it('formats a delta in the metric’s unit', () => {
    expect(formatDelta('recallAt10', 0.042)).toBe('+4.2 pts');
    expect(formatDelta('mrr', -0.031)).toBe('−0.031');
    expect(formatDelta('latencyP95Ms', 1200)).toBe('+1.2 s');
    expect(formatDelta('costUsd', -0.05)).toBe('−$0.0500');
  });
});
