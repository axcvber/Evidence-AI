'use client';

import { useSyncExternalStore } from 'react';
import { useTimeZone } from '@/components/time-zone';
import { calendarDate, clockTime, dateTime } from '@/lib/time';

const subscribe = () => () => undefined;

const formats = { time: clockTime, dateTime, date: calendarDate } as const;

export type LocalTimeFormat = keyof typeof formats;

/**
 * A time as text in the visitor's time zone: the time of day ("02:22 AM"), the date and time,
 * or the date. With the zone from the `tz` cookie (TimeZoneProvider) the server renders the
 * same text as the browser. Without it (the first visit) the server can't know the zone, so the
 * text is empty until the page runs in the browser. For text that isn't an element (a page title,
 * an aria-label); otherwise use `LocalTime`.
 */
export function useLocalTime(iso: string, format: LocalTimeFormat = 'time'): string {
  const timeZone = useTimeZone();
  const inBrowser = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  // The cookie's zone on both sides, so the server's text and the browser's match.
  if (timeZone) return formats[format](iso, timeZone);
  return inBrowser ? formats[format](iso) : '';
}

/** `useLocalTime` as a `<time>` element. */
export function LocalTime({
  iso,
  format = 'time',
  className,
}: {
  iso: string;
  format?: LocalTimeFormat;
  className?: string;
}) {
  return (
    <time dateTime={iso} className={className}>
      {useLocalTime(iso, format)}
    </time>
  );
}
