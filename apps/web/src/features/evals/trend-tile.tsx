'use client';

import type { EvalRun } from '@evidence/shared';
import { ArrowDownRight, ArrowUpRight, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import type { MetricKey } from './metric-format';
import { configSummary, delta, formatDelta, metricDef, setupKey } from './metric-format';
import { nearestIndex, trendGeometry } from './trend';

const BOX = { width: 240, height: 56, pad: 6 };

/** Percent metrics keep the full 0–100% scale; counts and times use their own range. */
const isPercent = (key: MetricKey) => metricDef(key).format(0.5).endsWith('%');

/**
 * One metric over a set's completed runs (oldest first): the latest value, its change since
 * the run before, and a sparkline with a crosshair that names each run. A dashed tick marks
 * a run whose setup differs from the one before (a change of setup, not a regression), and
 * a run that leaked restricted content is marked with an icon, never colour alone.
 */
export function TrendTile({ metric, runs }: { metric: MetricKey; runs: EvalRun[] }) {
  const def = metricDef(metric);
  const values = runs.map((run) => ({ id: run.id, value: run.metrics?.overall[metric] ?? null }));
  const geometry = trendGeometry(
    values,
    BOX,
    isPercent(metric) ? { domain: [0, 1] } : { minSpan: 1e-6 },
  );
  const [hover, setHover] = useState<number | null>(null);

  const withValue = runs.filter((run) => run.metrics?.overall[metric] != null);
  const latest = withValue.at(-1);
  const previous = withValue.at(-2);
  const change = delta(
    previous?.metrics?.overall[metric],
    latest?.metrics?.overall[metric],
    def.higherIsBetter,
  );
  const point = hover === null ? null : geometry.points[hover];
  const pointRun = point ? runs.find((run) => run.id === point.id) : undefined;

  return (
    <Card className="gap-2 overflow-visible py-4">
      <CardContent className="space-y-1 px-4">
        <div className="text-xs text-muted-foreground">{def.label}</div>
        <div className="flex items-baseline gap-2">
          <span className="text-xl font-semibold tabular-nums">
            {def.format(latest?.metrics?.overall[metric] ?? null)}
          </span>
          {change && change.direction !== 'same' && (
            <span
              className={`flex items-center text-xs tabular-nums ${change.direction === 'better' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}
              title={`${change.direction} than the run before`}
            >
              {change.diff > 0 ? (
                <ArrowUpRight className="size-3" />
              ) : (
                <ArrowDownRight className="size-3" />
              )}
              {formatDelta(metric, change.diff)}
            </span>
          )}
        </div>
        <div className="relative">
          <svg
            viewBox={`0 0 ${String(BOX.width)} ${String(BOX.height)}`}
            className="h-14 w-full overflow-visible text-primary"
            role="img"
            aria-label={`${def.label} over ${String(withValue.length)} runs`}
            onPointerMove={(event) => {
              if (geometry.points.length === 0) return;
              const rect = event.currentTarget.getBoundingClientRect();
              const x = ((event.clientX - rect.left) / rect.width) * BOX.width;
              setHover(nearestIndex(geometry.points, x));
            }}
            onPointerLeave={() => setHover(null)}
          >
            {runs.map((run, index) => {
              const before = runs[index - 1];
              if (!before || setupKey(before.config) === setupKey(run.config)) return null;
              const at = geometry.points.find((p) => p.id === run.id);
              if (!at) return null;
              return (
                <line
                  key={run.id}
                  x1={at.x - 4}
                  x2={at.x - 4}
                  y1={0}
                  y2={BOX.height}
                  className="stroke-muted-foreground/40"
                  strokeDasharray="2 3"
                />
              );
            })}
            <path
              d={geometry.path}
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinejoin="round"
            />
            {point && (
              <line
                x1={point.x}
                x2={point.x}
                y1={0}
                y2={BOX.height}
                className="stroke-foreground/30"
              />
            )}
            {geometry.points.map((p, index) => {
              const leaked =
                (runs.find((run) => run.id === p.id)?.metrics?.overall.leakedCases ?? 0) > 0;
              const last = index === geometry.points.length - 1;
              return (
                <circle
                  key={p.id}
                  cx={p.x}
                  cy={p.y}
                  r={leaked ? 5 : last || hover === index ? 4 : 2.5}
                  className={
                    leaked ? 'fill-red-600 stroke-background' : 'fill-current stroke-background'
                  }
                  strokeWidth={2}
                />
              );
            })}
          </svg>
          {point && pointRun && (
            <div
              // Anchored to the point's side, so it never runs off the tile's outer edge.
              className={`pointer-events-none absolute -top-2 z-10 w-56 -translate-y-full rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow ${
                point.x < BOX.width / 3
                  ? ''
                  : point.x > (BOX.width * 2) / 3
                    ? '-translate-x-full'
                    : '-translate-x-1/2'
              }`}
              style={{ left: `${String((point.x / BOX.width) * 100)}%` }}
            >
              <div className="font-medium tabular-nums">{def.format(point.value)}</div>
              <div className="text-muted-foreground">
                {new Date(pointRun.createdAt).toLocaleString(undefined, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </div>
              <div className="text-muted-foreground">{configSummary(pointRun.config)}</div>
              {(pointRun.metrics?.overall.leakedCases ?? 0) > 0 && (
                <div className="mt-1 flex items-center gap-1 font-medium">
                  <ShieldAlert className="size-3 text-red-600" /> Leaked restricted content
                </div>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
