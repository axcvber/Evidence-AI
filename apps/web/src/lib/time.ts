// A fixed locale: these are rendered on the server too, whose locale is not the visitor's.
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const date = new Intl.DateTimeFormat('en', { dateStyle: 'medium' });

/**
 * How long ago `iso` was: "just now", "5 minutes ago", "yesterday", … and the date itself
 * after a month. `now` is for tests.
 */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const then = new Date(iso).getTime();
  const minutes = Math.round((then - now) / 60_000);
  if (Math.abs(minutes) < 1) return 'just now';
  if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relative.format(hours, 'hour');
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 31) return relative.format(days, 'day');
  return date.format(then);
}

/**
 * How long ago `iso` was, to the day: "today", "yesterday", "12 days ago", "3 months ago",
 * "2 years ago". For dates where the hour doesn't matter. `now` is for tests.
 */
export function daysAgo(iso: string, now: number = Date.now()): string {
  const days = Math.round((new Date(iso).getTime() - now) / 86_400_000);
  if (Math.abs(days) < 1) return 'today';
  if (Math.abs(days) < 31) return relative.format(days, 'day');
  if (Math.abs(days) < 365) return relative.format(Math.round(days / 30), 'month');
  return relative.format(Math.round(days / 365), 'year');
}

/** The time of day as "02:22 AM", in the given time zone (the browser's by default). */
export function clockTime(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone,
  }).format(new Date(iso));
}

/** A date and time as "Dec 15, 2026, 2:22 AM", in the given time zone (the browser's by default). */
export function dateTime(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(iso));
}

/** A date as "Dec 15, 2026", in the given time zone (the browser's by default). */
export function calendarDate(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone }).format(new Date(iso));
}
