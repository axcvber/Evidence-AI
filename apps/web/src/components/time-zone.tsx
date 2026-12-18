'use client';

import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { TIME_ZONE_COOKIE } from '@/lib/time-zone';

const TimeZoneContext = createContext<string | null>(null);

/** The visitor's time zone from the cookie, or null before the browser has saved it. */
export function useTimeZone(): string | null {
  return useContext(TimeZoneContext);
}

/**
 * Gives the page the time zone the server read from the cookie, and keeps the cookie up to date
 * with the browser's zone (the first visit, or after travelling) for the next page load.
 */
export function TimeZoneProvider({
  timeZone,
  children,
}: {
  timeZone: string | null;
  children: ReactNode;
}) {
  useEffect(() => {
    const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (browserZone !== timeZone) {
      document.cookie = `${TIME_ZONE_COOKIE}=${encodeURIComponent(browserZone)}; path=/; max-age=${String(60 * 60 * 24 * 365)}; samesite=lax`;
    }
  }, [timeZone]);
  return <TimeZoneContext.Provider value={timeZone}>{children}</TimeZoneContext.Provider>;
}
