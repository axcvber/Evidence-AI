// Geometry of the trend sparklines: pure, so it is unit-tested without rendering.

export interface TrendPoint {
  /** The run it is from. */
  id: string;
  value: number | null;
}

export interface TrendGeometry {
  /** SVG path through the points that have a value (gaps where a run has none). */
  path: string;
  points: { id: string; x: number; y: number; value: number }[];
  min: number;
  max: number;
}

/**
 * Places the points left to right, oldest first, in a `width` × `height` box with `pad` inside
 * it. The y range is the data's own, widened to at least `minSpan` so noise doesn't look like a
 * cliff; percentages pass [0, 1] as `domain` to keep the full scale.
 */
export function trendGeometry(
  values: readonly TrendPoint[],
  box: { width: number; height: number; pad: number },
  options: { domain?: [number, number]; minSpan?: number } = {},
): TrendGeometry {
  const present = values.flatMap((p) => (p.value === null ? [] : [p.value]));
  if (present.length === 0) return { path: '', points: [], min: 0, max: 0 };
  let [min, max] = options.domain ?? [Math.min(...present), Math.max(...present)];
  const span = options.minSpan ?? 0;
  if (max - min < span) {
    const mid = (max + min) / 2;
    [min, max] = [mid - span / 2, mid + span / 2];
  }
  const innerW = box.width - box.pad * 2;
  const innerH = box.height - box.pad * 2;
  const step = values.length > 1 ? innerW / (values.length - 1) : 0;
  const yOf = (value: number) =>
    max === min ? box.height / 2 : box.pad + innerH - ((value - min) / (max - min)) * innerH;

  const points: TrendGeometry['points'] = [];
  let path = '';
  let drawing = false;
  values.forEach((point, index) => {
    if (point.value === null) {
      drawing = false;
      return;
    }
    const x = values.length > 1 ? box.pad + index * step : box.width / 2;
    const y = yOf(point.value);
    points.push({ id: point.id, x, y, value: point.value });
    path += `${drawing ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
    drawing = true;
  });
  return { path, points, min, max };
}

/** The index of the point nearest to x (the crosshair snaps to it). */
export function nearestIndex(points: readonly { x: number }[], x: number): number {
  let best = 0;
  points.forEach((point, index) => {
    if (Math.abs(point.x - x) < Math.abs((points[best]?.x ?? Infinity) - x)) best = index;
  });
  return best;
}
