import type { UsageLimits } from '@evidence/ai';
import type { MyUsage, UsageCategory, UsageReport } from '@evidence/shared';
import { usageCategory, usageLevel, usageMonthOf, usageMonthRange } from '@evidence/shared';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { TenantDb } from '../tenancy/tenant-db.js';
import { USAGE_LIMITS } from './usage-limits.module.js';

// Every query runs in the request's tenant transaction. usage_events and cost_reservations are
// tenant-RLS tables the app role reads directly; questions come from the two SECURITY DEFINER
// functions of migration 0018, the only read path over other members' messages (aggregates and
// anonymous unanswered text).

const UNANSWERED_ROWS = 20;
const MEMBER_ROWS = 50;

/** The operations a member's own questions cause: what the member limit counts. */
const memberOperation = sql`(operation like 'chat.%' or operation like 'search.%')`;

interface OperationRow extends Record<string, unknown> {
  operation: string;
  provider: string;
  model: string;
  cost: string;
  input_tokens: string;
  output_tokens: string;
  calls: string;
}

interface QuestionStatsRow extends Record<string, unknown> {
  questions: string;
  answered: string;
  not_found: string;
  failed: string;
  stopped: string;
  latency_p50_ms: number | null;
  latency_p95_ms: number | null;
  first_token_p95_ms: number | null;
}

interface UnansweredRow extends Record<string, unknown> {
  question: string;
  times_asked: string;
  askers: string;
  last_asked_at: string | Date;
}

const iso = (value: string | Date) => new Date(value).toISOString();
const usd = (value: string | number) => Math.round(Number(value) * 1e6) / 1e6;

@Injectable()
export class UsageService {
  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(USAGE_LIMITS) private readonly limits: UsageLimits,
  ) {}

  async report(month: string | undefined, now = new Date()): Promise<UsageReport> {
    const current = usageMonthOf(now);
    const shown = month ?? current;
    const { from, to } = usageMonthRange(shown);
    const live = shown === current;
    // One after another: they share the request's transaction, a single connection.
    const operations = await this.operations(from, to);
    const daily = await this.daily(from, to);
    const members = await this.memberSpend(from, to);
    const reserved = live ? await this.reserved() : 0;
    const memberReserved = live ? await this.reservedByMember() : new Map<string, number>();
    const questions = await this.questionStats(from, to);
    const unanswered = await this.unanswered(from, to);
    const spend = summarize(operations);
    const { workspaceMonthlyUsd, memberMonthlyUsd } = this.limits;
    return {
      month: shown,
      resetsAt: to.toISOString(),
      limits: { workspaceMonthlyUsd, memberMonthlyUsd },
      workspaceLevel: usageLevel(spend.costUsd + reserved, workspaceMonthlyUsd),
      spend: {
        ...spend,
        reservedUsd: usd(reserved),
        daily: fillDays(daily, from, live ? now : new Date(to.getTime() - 1)),
      },
      questions,
      members: members.map((member) => ({
        ...member,
        level: usageLevel(
          member.costUsd + (memberReserved.get(member.userId) ?? 0),
          memberMonthlyUsd,
        ),
      })),
      unanswered,
    };
  }

  /** The caller's own question spend this month, and only the workspace's level. */
  async mine(userId: string, now = new Date()): Promise<MyUsage> {
    const month = usageMonthOf(now);
    const { from, to } = usageMonthRange(month);
    const [row] = (
      await this.tenantDb.tx.execute<{ mine: string; workspace: string }>(sql`
        select
          (select coalesce(sum(cost_usd), 0) from usage_events
            where created_at >= ${from} and created_at < ${to}
              and user_id = ${userId} and ${memberOperation})
          + (select coalesce(sum(amount_usd), 0) from cost_reservations
              where expires_at > now() and user_id = ${userId} and ${memberOperation}) as mine,
          (select coalesce(sum(cost_usd), 0) from usage_events
            where created_at >= ${from} and created_at < ${to})
          + (select coalesce(sum(amount_usd), 0) from cost_reservations
              where expires_at > now()) as workspace`)
    ).rows;
    const spentUsd = usd(row?.mine ?? 0);
    const { workspaceMonthlyUsd, memberMonthlyUsd } = this.limits;
    return {
      month,
      resetsAt: to.toISOString(),
      member: {
        spentUsd,
        limitUsd: memberMonthlyUsd,
        level: usageLevel(spentUsd, memberMonthlyUsd),
      },
      workspace: { level: usageLevel(Number(row?.workspace ?? 0), workspaceMonthlyUsd) },
    };
  }

  private async operations(from: Date, to: Date): Promise<OperationRow[]> {
    const result = await this.tenantDb.tx.execute<OperationRow>(sql`
      select operation, provider, model, sum(cost_usd)::text as cost,
             sum(input_tokens)::text as input_tokens, sum(output_tokens)::text as output_tokens,
             count(*)::text as calls
      from usage_events
      where created_at >= ${from} and created_at < ${to}
      group by operation, provider, model`);
    return result.rows;
  }

  private async daily(from: Date, to: Date): Promise<Map<string, number>> {
    const result = await this.tenantDb.tx.execute<{ day: string; cost: string }>(sql`
      select to_char(created_at at time zone 'utc', 'YYYY-MM-DD') as day,
             sum(cost_usd)::text as cost
      from usage_events
      where created_at >= ${from} and created_at < ${to}
      group by 1`);
    return new Map(result.rows.map((row) => [row.day, usd(row.cost)]));
  }

  private async memberSpend(
    from: Date,
    to: Date,
  ): Promise<{ userId: string; name: string | null; costUsd: number }[]> {
    // Users RLS hides people who are no longer members: their name is null.
    const result = await this.tenantDb.tx.execute<{
      user_id: string;
      name: string | null;
      cost: string;
    }>(sql`
      select e.user_id, u.name, sum(e.cost_usd)::text as cost
      from usage_events e
      left join users u on u.id = e.user_id
      where e.created_at >= ${from} and e.created_at < ${to}
        and e.user_id is not null and ${memberOperation}
      group by e.user_id, u.name
      order by sum(e.cost_usd) desc, e.user_id
      limit ${MEMBER_ROWS}`);
    return result.rows.map((row) => ({
      userId: row.user_id,
      name: row.name,
      costUsd: usd(row.cost),
    }));
  }

  private async reserved(): Promise<number> {
    const result = await this.tenantDb.tx.execute<{ reserved: string }>(sql`
      select coalesce(sum(amount_usd), 0)::text as reserved
      from cost_reservations where expires_at > now()`);
    return Number(result.rows[0]?.reserved ?? 0);
  }

  private async reservedByMember(): Promise<Map<string, number>> {
    const result = await this.tenantDb.tx.execute<{ user_id: string; reserved: string }>(sql`
      select user_id, sum(amount_usd)::text as reserved
      from cost_reservations
      where expires_at > now() and user_id is not null and ${memberOperation}
      group by user_id`);
    return new Map(result.rows.map((row) => [row.user_id, Number(row.reserved)]));
  }

  private async questionStats(from: Date, to: Date): Promise<UsageReport['questions']> {
    const result = await this.tenantDb.tx.execute<QuestionStatsRow>(
      sql`select * from usage_question_stats(${from}, ${to})`,
    );
    const row = result.rows[0];
    return {
      total: Number(row?.questions ?? 0),
      answered: Number(row?.answered ?? 0),
      notFound: Number(row?.not_found ?? 0),
      failed: Number(row?.failed ?? 0),
      stopped: Number(row?.stopped ?? 0),
      latencyP50Ms: row?.latency_p50_ms ?? null,
      latencyP95Ms: row?.latency_p95_ms ?? null,
      firstTokenP95Ms: row?.first_token_p95_ms ?? null,
    };
  }

  private async unanswered(from: Date, to: Date): Promise<UsageReport['unanswered']> {
    const result = await this.tenantDb.tx.execute<UnansweredRow>(
      sql`select * from usage_unanswered_questions(${from}, ${to}, ${UNANSWERED_ROWS})`,
    );
    return result.rows.map((row) => ({
      question: row.question,
      timesAsked: Number(row.times_asked),
      askers: Number(row.askers),
      lastAskedAt: iso(row.last_asked_at),
    }));
  }
}

/** Totals, and the same rows grouped by category and by model (most expensive first). */
function summarize(rows: OperationRow[]): Omit<UsageReport['spend'], 'reservedUsd' | 'daily'> {
  const categories = new Map<UsageCategory, { costUsd: number; calls: number; tokens: number }>();
  const models = new Map<
    string,
    { provider: string; model: string; costUsd: number; calls: number; tokens: number }
  >();
  let costUsd = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let calls = 0;
  for (const row of rows) {
    const cost = Number(row.cost);
    const tokens = Number(row.input_tokens) + Number(row.output_tokens);
    const count = Number(row.calls);
    costUsd += cost;
    inputTokens += Number(row.input_tokens);
    outputTokens += Number(row.output_tokens);
    calls += count;
    const category = usageCategory(row.operation);
    const c = categories.get(category) ?? { costUsd: 0, calls: 0, tokens: 0 };
    categories.set(category, {
      costUsd: c.costUsd + cost,
      calls: c.calls + count,
      tokens: c.tokens + tokens,
    });
    const key = `${row.provider}:${row.model}`;
    const m = models.get(key) ?? {
      provider: row.provider,
      model: row.model,
      costUsd: 0,
      calls: 0,
      tokens: 0,
    };
    models.set(key, {
      ...m,
      costUsd: m.costUsd + cost,
      calls: m.calls + count,
      tokens: m.tokens + tokens,
    });
  }
  const byCost = (a: { costUsd: number }, b: { costUsd: number }) => b.costUsd - a.costUsd;
  return {
    costUsd: usd(costUsd),
    inputTokens,
    outputTokens,
    calls,
    byCategory: [...categories]
      .map(([category, c]) => ({ category, ...c, costUsd: usd(c.costUsd) }))
      .sort(byCost),
    byModel: [...models.values()].map((m) => ({ ...m, costUsd: usd(m.costUsd) })).sort(byCost),
  };
}

/** One entry per day from the month's first day to `last`, with zeros for days without spend. */
function fillDays(costs: Map<string, number>, from: Date, last: Date) {
  const days: { date: string; costUsd: number }[] = [];
  for (let day = new Date(from); day <= last; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    days.push({ date, costUsd: costs.get(date) ?? 0 });
  }
  return days;
}
