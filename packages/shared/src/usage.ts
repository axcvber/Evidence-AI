import { z } from 'zod';

// Spend against the monthly usage limits (PHASES 5.5). The limits are deploy configuration
// (MONTHLY_USAGE_LIMIT_USD, MEMBER_MONTHLY_USAGE_LIMIT_USD) and count calendar months in UTC.

/** Share of a limit at which the app warns. */
export const USAGE_WARNING_RATIO = 0.8;

export const usageLevels = ['unlimited', 'ok', 'warning', 'exceeded'] as const;
export const usageLevelSchema = z.enum(usageLevels);
export type UsageLevel = z.infer<typeof usageLevelSchema>;

/** How close `spentUsd` is to `limitUsd` (null: no limit). */
export function usageLevel(spentUsd: number, limitUsd: number | null): UsageLevel {
  if (limitUsd === null) return 'unlimited';
  if (spentUsd >= limitUsd) return 'exceeded';
  return spentUsd >= limitUsd * USAGE_WARNING_RATIO ? 'warning' : 'ok';
}

/** A calendar month, `YYYY-MM`. */
export const usageMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM');

/** The UTC month `date` falls in, as `YYYY-MM`. */
export function usageMonthOf(date: Date): string {
  return date.toISOString().slice(0, 7);
}

/** The month's first instant and the next month's first instant (UTC): `[from, to)`. */
export function usageMonthRange(month: string): { from: Date; to: Date } {
  const [year, index] = month.split('-').map(Number) as [number, number];
  return { from: new Date(Date.UTC(year, index - 1, 1)), to: new Date(Date.UTC(year, index, 1)) };
}

/** The `count` months up to and including `month`, newest first. */
export function previousUsageMonths(month: string, count: number): string[] {
  const { from } = usageMonthRange(month);
  return Array.from({ length: count }, (_, i) =>
    usageMonthOf(new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() - i, 1))),
  );
}

export const usageCategories = ['questions', 'indexing', 'evals', 'other'] as const;
export const usageCategorySchema = z.enum(usageCategories);
export type UsageCategory = z.infer<typeof usageCategorySchema>;

/**
 * What a metered operation was for. `questions` is what members' own questions cost (chat and
 * search), the spend their member limit counts.
 */
export function usageCategory(operation: string): UsageCategory {
  if (operation.startsWith('chat.') || operation.startsWith('search.')) return 'questions';
  if (operation.startsWith('ingest.')) return 'indexing';
  if (operation.startsWith('eval.')) return 'evals';
  return 'other';
}
