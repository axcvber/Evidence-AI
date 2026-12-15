/**
 * The cookie where the browser keeps its time zone ("Europe/Kyiv"), so pages render times on the
 * server in the visitor's zone: the same text the browser renders, with nothing to fill in later.
 */
export const TIME_ZONE_COOKIE = 'tz';

/** The zone if it is one the runtime knows, else null (a stale or tampered cookie is ignored). */
export function validTimeZone(value: string | undefined): string | null {
  if (!value) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return null;
  }
}
