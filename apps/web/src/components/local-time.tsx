'use client';

import { useSyncExternalStore } from 'react';
import { clockTime } from '@/lib/time';

const subscribe = () => () => undefined;

/**
 * A time of day ("02:22 AM") in the visitor's time zone. The server doesn't know that zone, so
 * the time is filled in once the page runs in the browser; until then the element is empty.
 */
export function LocalTime({ iso, className }: { iso: string; className?: string }) {
  const inBrowser = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return (
    <time dateTime={iso} className={className}>
      {inBrowser ? clockTime(iso) : null}
    </time>
  );
}
