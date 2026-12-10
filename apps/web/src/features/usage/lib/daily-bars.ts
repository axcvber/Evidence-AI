// Geometry of the daily cost chart, kept pure so it can be tested without rendering.

export interface Box {
  width: number;
  height: number;
  /** Space below the bars for the baseline. */
  pad: number;
}

export interface Bar {
  date: string;
  costUsd: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Thin bars with a 2px gap, on a scale from zero to the busiest day (zero days stay empty). */
export function dailyBars(days: { date: string; costUsd: number }[], box: Box): Bar[] {
  if (days.length === 0) return [];
  const slot = box.width / days.length;
  const gap = Math.min(2, slot / 3);
  const max = Math.max(...days.map((day) => day.costUsd));
  const plot = box.height - box.pad;
  return days.map((day, index) => {
    const height = max > 0 ? (day.costUsd / max) * plot : 0;
    // A day with any spend stays visible, however small next to the busiest.
    const shown = day.costUsd > 0 ? Math.max(height, 2) : 0;
    return {
      date: day.date,
      costUsd: day.costUsd,
      x: index * slot + gap / 2,
      y: plot - shown,
      width: slot - gap,
      height: shown,
    };
  });
}

/** The bar under `x` (in box units), or null outside the chart. */
export function barAt(bars: Bar[], x: number, width: number): number | null {
  if (bars.length === 0 || x < 0 || x > width) return null;
  return Math.min(bars.length - 1, Math.floor((x / width) * bars.length));
}
