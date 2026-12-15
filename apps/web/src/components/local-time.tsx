'use client';

import { useSyncExternalStore } from 'react';
import { useTimeZone } from '@/components/time-zone';
import { clockTime, dateTime } from '@/lib/time';

const subscribe = () => () => undefined;

const formats = { time: clockTime, dateTime } as const;

/**
 * A time in the visitor's time zone: the time of day ("02:22 AM") or, with `format="dateTime"`,
 * the date and time. With the zone from the `tz` cookie (TimeZoneProvider) the server renders
 * the same text as the browser. Without it (the first visit) the server can't know the zone,
 * so the element is empty until the page runs in the browser.
 */
export function LocalTime({
  iso,
  format = 'time',
  className,
}: {
  iso: string;
  format?: keyof typeof formats;
  className?: string;
}) {
  const timeZone = useTimeZone();
  const inBrowser = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  // The cookie's zone on both sides, so the server's text and the browser's match.
  const text = timeZone ? formats[format](iso, timeZone) : inBrowser ? formats[format](iso) : null;
  return (
    <time dateTime={iso} className={className}>
      {text}
    </time>
  );
}
