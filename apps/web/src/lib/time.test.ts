import { describe, expect, it } from 'vitest';
import { calendarDate, clockTime, dateTime, daysAgo, timeAgo } from './time';

const now = Date.parse('2026-12-10T12:00:00.000Z');
const before = (ms: number) => new Date(now - ms).toISOString();
const MINUTE = 60_000;

describe('timeAgo', () => {
  it('says "just now" under a minute', () => {
    expect(timeAgo(before(20_000), now)).toBe('just now');
  });

  it('counts minutes, hours and days', () => {
    expect(timeAgo(before(5 * MINUTE), now)).toBe('5 minutes ago');
    expect(timeAgo(before(3 * 60 * MINUTE), now)).toBe('3 hours ago');
    expect(timeAgo(before(24 * 60 * MINUTE), now)).toBe('yesterday');
    expect(timeAgo(before(10 * 24 * 60 * MINUTE), now)).toBe('10 days ago');
  });

  it('shows the date after a month', () => {
    expect(timeAgo('2026-09-01T12:00:00.000Z', now)).toBe('Sep 1, 2026');
  });
});

describe('daysAgo', () => {
  const DAY = 24 * 60 * MINUTE;

  it('says "today" within the day', () => {
    expect(daysAgo(before(5 * 60 * MINUTE), now)).toBe('today');
  });

  it('counts days, then months, then years', () => {
    expect(daysAgo(before(DAY), now)).toBe('yesterday');
    expect(daysAgo(before(12 * DAY), now)).toBe('12 days ago');
    expect(daysAgo(before(95 * DAY), now)).toBe('3 months ago');
    expect(daysAgo(before(800 * DAY), now)).toBe('2 years ago');
  });
});

describe('clockTime', () => {
  it('shows hours and minutes with AM or PM', () => {
    expect(clockTime('2026-12-10T02:22:00.000Z', 'UTC')).toBe('02:22 AM');
    expect(clockTime('2026-12-10T14:05:00.000Z', 'UTC')).toBe('02:05 PM');
  });

  it('uses the given time zone', () => {
    expect(clockTime('2026-12-10T02:22:00.000Z', 'America/New_York')).toBe('09:22 PM');
  });
});

describe('dateTime', () => {
  it('shows the date and the time', () => {
    expect(dateTime('2026-12-15T02:22:00.000Z', 'UTC')).toBe('Dec 15, 2026, 2:22 AM');
  });
});

describe('calendarDate', () => {
  it('shows the date alone', () => {
    expect(calendarDate('2026-12-15T23:30:00.000Z', 'UTC')).toBe('Dec 15, 2026');
    expect(calendarDate('2026-12-15T23:30:00.000Z', 'Europe/Kyiv')).toBe('Dec 16, 2026');
  });
});
