import { z } from 'zod';
import { usageCategorySchema, usageLevelSchema, usageMonthSchema } from '../usage.js';
import { defineEndpoint } from './define.js';

const money = z.number().nonnegative();
const count = z.number().int().nonnegative();

export const usageReportSchema = z.object({
  month: usageMonthSchema,
  /** First instant of the next month (UTC), when the limits start again. */
  resetsAt: z.iso.datetime(),
  /** Deploy configuration, read-only; null means no limit. */
  limits: z.object({
    workspaceMonthlyUsd: money.nullable(),
    memberMonthlyUsd: money.nullable(),
  }),
  workspaceLevel: usageLevelSchema,
  spend: z.object({
    costUsd: money,
    /** Budget held by calls running now (current month only); the limit counts it too. */
    reservedUsd: money,
    inputTokens: count,
    outputTokens: count,
    calls: count,
    byCategory: z.array(
      z.object({ category: usageCategorySchema, costUsd: money, calls: count, tokens: count }),
    ),
    byModel: z.array(
      z.object({
        provider: z.string(),
        model: z.string(),
        costUsd: money,
        calls: count,
        tokens: count,
      }),
    ),
    /** Every day of the month up to today (or the month's end), zeros included. */
    daily: z.array(z.object({ date: z.iso.date(), costUsd: money })),
  }),
  questions: z.object({
    total: count,
    answered: count,
    notFound: count,
    failed: count,
    stopped: count,
    latencyP50Ms: count.nullable(),
    latencyP95Ms: count.nullable(),
    firstTokenP95Ms: count.nullable(),
  }),
  /** Spend of members' own questions against the member limit, highest first. */
  members: z.array(
    z.object({
      userId: z.uuid(),
      /** Null for someone who is no longer a member. */
      name: z.string().nullable(),
      costUsd: money,
      level: usageLevelSchema,
    }),
  ),
  /** Questions the documents couldn't answer: text only, never who asked. */
  unanswered: z.array(
    z.object({
      question: z.string(),
      timesAsked: count,
      askers: count,
      lastAskedAt: z.iso.datetime(),
    }),
  ),
});

export type UsageReport = z.output<typeof usageReportSchema>;

export const myUsageSchema = z.object({
  month: usageMonthSchema,
  resetsAt: z.iso.datetime(),
  member: z.object({ spentUsd: money, limitUsd: money.nullable(), level: usageLevelSchema }),
  /** Only the level: the workspace's amounts are for admins (the Usage page). */
  workspace: z.object({ level: usageLevelSchema }),
});

export type MyUsage = z.output<typeof myUsageSchema>;

export const usageEndpoints = {
  report: defineEndpoint({
    method: 'GET',
    path: '/usage',
    summary: "The workspace's AI spend, questions and unanswered questions for a month",
    query: z.object({ month: usageMonthSchema.optional() }),
    response: usageReportSchema,
  }),
  mine: defineEndpoint({
    method: 'GET',
    path: '/usage/me',
    summary: "The caller's spend this month against their limit, and the workspace's level",
    response: myUsageSchema,
  }),
};
