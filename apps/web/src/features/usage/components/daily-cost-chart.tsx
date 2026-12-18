'use client';

import { useState } from 'react';
import { barAt, dailyBars } from '../lib/daily-bars';
import { formatUsd } from '../lib/usage-format';

const BOX = { width: 600, height: 140, pad: 1 };

const dayLabel = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

/**
 * Cost per day of the month (UTC): one series, so no legend; the hovered day's value is in a
 * tooltip, and the same numbers are available as a table.
 */
export function DailyCostChart({ days }: { days: { date: string; costUsd: number }[] }) {
  const bars = dailyBars(days, BOX);
  const [hover, setHover] = useState<number | null>(null);
  const hovered = hover === null ? null : bars[hover];
  const max = Math.max(0, ...days.map((day) => day.costUsd));
  const first = days[0];
  const last = days.at(-1);

  if (max === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">No AI spend in this month.</p>
    );
  }
  return (
    <div className="space-y-2">
      <div className="relative">
        <svg
          viewBox={`0 0 ${String(BOX.width)} ${String(BOX.height)}`}
          preserveAspectRatio="none"
          className="h-36 w-full overflow-visible text-primary"
          role="img"
          aria-label={`Cost per day, highest ${formatUsd(max)}`}
          onPointerMove={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            setHover(
              barAt(bars, ((event.clientX - rect.left) / rect.width) * BOX.width, BOX.width),
            );
          }}
          onPointerLeave={() => setHover(null)}
        >
          {bars.map((bar, index) => (
            <rect
              key={bar.date}
              x={bar.x}
              y={bar.y}
              width={bar.width}
              height={bar.height}
              rx={Math.min(4, bar.width / 2)}
              fill="currentColor"
              opacity={hover === null || hover === index ? 1 : 0.45}
            />
          ))}
          <line
            x1={0}
            x2={BOX.width}
            y1={BOX.height - BOX.pad}
            y2={BOX.height - BOX.pad}
            className="stroke-border"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {hovered && (
          <div
            className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full rounded-md border bg-popover px-2 py-1 text-xs whitespace-nowrap shadow-sm"
            style={{ left: `${String(((hovered.x + hovered.width / 2) / BOX.width) * 100)}%` }}
          >
            <span className="text-muted-foreground">{dayLabel(hovered.date)}</span>{' '}
            <span className="font-medium tabular-nums">{formatUsd(hovered.costUsd)}</span>
          </div>
        )}
      </div>
      {first && last && (
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>{dayLabel(first.date)}</span>
          <span>{dayLabel(last.date)}</span>
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground">Show as a table</summary>
        <table className="mt-2 w-full max-w-xs text-xs">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-1 font-normal">Day</th>
              <th className="py-1 text-right font-normal">Cost</th>
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day.date} className="border-t">
                <td className="py-1">{dayLabel(day.date)}</td>
                <td className="py-1 text-right tabular-nums">{formatUsd(day.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
