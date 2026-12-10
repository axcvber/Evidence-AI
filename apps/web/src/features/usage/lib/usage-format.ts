import type { UsageCategory, UsageLevel } from '@evidence/shared';

export const formatUsd = (value: number) =>
  value > 0 && value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`;

export const formatCount = (value: number) => new Intl.NumberFormat('en-US').format(value);

/** 1,234 → 1.2K, 2,310,455 → 2.3M. */
export const formatCompact = (value: number) =>
  new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value);

export const formatMs = (value: number | null) =>
  value === null ? '–' : value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${String(value)} ms`;

export const formatPercent = (part: number, whole: number) =>
  whole === 0 ? '–' : `${Math.round((part / whole) * 100)}%`;

/** "1 January" for an ISO instant, in UTC (the limits' calendar). */
export const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/** "December 2026" for `2026-12`. */
export const formatMonth = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

export const categoryLabels: Record<UsageCategory, string> = {
  questions: 'Questions and search',
  indexing: 'Indexing documents',
  evals: 'Evals',
  other: 'Other',
};

export const levelLabels: Record<UsageLevel, string> = {
  unlimited: 'No limit',
  ok: 'Within limit',
  warning: 'Over 80%',
  exceeded: 'Limit reached',
};
