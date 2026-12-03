import { AsyncLocalStorage } from 'node:async_hooks';
import {
  costReservations,
  Database,
  Transaction,
  usageEvents,
  withTenantContext,
} from '@evidence/db';
import { and, eq, lte, sql } from 'drizzle-orm';
import { inputCostUsd } from './pricing.js';

/**
 * Monthly AI spend allowed (USD, calendar month in UTC), the same for every workspace and every
 * member: deploy configuration (env vars), never set from the app. Null means no limit, which
 * only development and tests allow.
 */
export interface UsageLimits {
  /** Everything a workspace spends: members' questions and system work such as indexing. */
  workspaceMonthlyUsd: number | null;
  /** What one member's own questions and searches spend in a workspace. */
  memberMonthlyUsd: number | null;
}

export const NO_USAGE_LIMITS: UsageLimits = { workspaceMonthlyUsd: null, memberMonthlyUsd: null };

export type UsageLimitScope = 'workspace' | 'member';

/** Who a paid call is for, and the usage limits it must stay within. */
export interface TenantCallContext {
  tenantId: string;
  /** Who caused the call; null for system work. */
  userId?: string | null | undefined;
  limits: UsageLimits;
}

/** A usage limit is reached; the message is shown to users. */
export class CostLimitExceededError extends Error {
  override readonly name = 'CostLimitExceededError';

  constructor(readonly scope: UsageLimitScope = 'workspace') {
    super(
      scope === 'member'
        ? "You've used your AI budget for this month. It renews on the 1st of next month."
        : "This workspace has used this month's AI budget. It renews on the 1st of next month.",
    );
  }
}

export interface MeteredCallContext {
  tenantId: string;
  /** Who caused the call; null for system work. */
  userId?: string | null | undefined;
  /** Required, so no call can forget them: NO_USAGE_LIMITS is a deliberate choice. */
  limits: UsageLimits;
  /** What the call is for, e.g. `ingest.embed`. */
  operation: string;
  provider: string;
  model: string;
  /** Cost the call is expected to add, checked against the limit before it is made. */
  estimatedCostUsd: number;
  metadata?: Record<string, unknown>;
}

export interface MeteredOutcome<T> {
  value: T;
  inputTokens: number;
  outputTokens?: number;
  /** The call's cost when it isn't priced by tokens (e.g. rerank, billed per search). */
  costUsd?: number;
  /** Known only after the call (e.g. units billed); merged into the context's metadata. */
  metadata?: Record<string, unknown>;
}

const usageScope = new AsyncLocalStorage<Record<string, unknown>>();

/**
 * Adds `metadata` to every usage_events row recorded while `fn` runs, e.g. the `messageId` of
 * a chat turn on its rewrite, embedding, rerank and answer calls.
 */
export function withUsageMetadata<T>(metadata: Record<string, unknown>, fn: () => T): T {
  return usageScope.run({ ...usageScope.getStore(), ...metadata }, fn);
}

/** How long a reservation counts if its call never records (the process died mid-call). */
export const RESERVATION_TTL_MS = 15 * 60_000;

/** Budget held for one call until its usage is recorded or it fails. */
export interface Reservation {
  id: string;
  tenantId: string;
}

/**
 * Spend a member's own questions cause (chat and search calls). System work recorded with a
 * user, such as indexing the documents they upload, counts only toward the workspace limit.
 */
const memberSpend = (operation: unknown) =>
  sql`(${operation} like 'chat.%' or ${operation} like 'search.%')`;

const monthStart = sql`date_trunc('month', now() at time zone 'utc') at time zone 'utc'`;

/** This month's spend plus the budget held by calls in flight, for the workspace or a member. */
function committedSql(tenantId: string, userId: string | null) {
  const usageOf = userId
    ? sql`and u.user_id = ${userId} and ${memberSpend(sql`u.operation`)}`
    : sql``;
  const reservedOf = userId
    ? sql`and r.user_id = ${userId} and ${memberSpend(sql`r.operation`)}`
    : sql``;
  return sql`
    (select coalesce(sum(u.cost_usd), 0) from usage_events u
      where u.tenant_id = ${tenantId} and u.created_at >= ${monthStart} ${usageOf})
    + (select coalesce(sum(r.amount_usd), 0) from cost_reservations r
        where r.tenant_id = ${tenantId} and r.expires_at > now() ${reservedOf})`;
}

interface LimitCheck {
  tenantId: string;
  userId?: string | null | undefined;
  operation?: string;
  limits: UsageLimits;
  estimatedCostUsd: number;
}

/** The first limit that `estimatedCostUsd` more would exceed, or null. */
async function exceededScope(tx: Transaction, check: LimitCheck): Promise<UsageLimitScope | null> {
  const { workspaceMonthlyUsd, memberMonthlyUsd } = check.limits;
  const estimate = check.estimatedCostUsd;
  const over = async (limit: number, userId: string | null) => {
    const result = await tx.execute<{ over: boolean }>(sql`
      select ${committedSql(check.tenantId, userId)} + ${estimate}::numeric > ${limit}::numeric as over`);
    return result.rows[0]?.over ?? true;
  };
  if (workspaceMonthlyUsd !== null && (await over(workspaceMonthlyUsd, null))) return 'workspace';
  const member = isMemberCall(check) ? check.userId : null;
  if (memberMonthlyUsd !== null && member && (await over(memberMonthlyUsd, member))) {
    return 'member';
  }
  return null;
}

/** A call a member caused by asking (not system work done on their behalf). */
function isMemberCall(check: LimitCheck): check is LimitCheck & { userId: string } {
  if (!check.userId) return false;
  return check.operation === undefined || /^(chat|search)\./.test(check.operation);
}

const hasLimits = (limits: UsageLimits) =>
  limits.workspaceMonthlyUsd !== null || limits.memberMonthlyUsd !== null;

/**
 * Throws unless this month's spend, plus the budget reserved by calls in flight, plus
 * `estimate` stays within the usage limits (workspace and, for a member, theirs). A check
 * only (e.g. before a chat turn starts): calls that spend reserve with `reserveBudget`.
 */
export async function assertWithinLimit(db: Database, check: LimitCheck): Promise<void> {
  if (!hasLimits(check.limits)) return;
  const scope = await withTenantContext(db, { tenantId: check.tenantId }, (tx) =>
    exceededScope(tx, check),
  );
  if (scope) throw new CostLimitExceededError(scope);
}

/**
 * Reserves a call's upper-bound estimate before it runs, or throws `CostLimitExceededError`.
 * A per-workspace advisory lock serializes the checks and the insert, so concurrent calls
 * can't each see the same headroom: together they never exceed a limit. The lock lasts only
 * this short transaction, never the provider call. Without limits nothing is reserved.
 */
export async function reserveBudget(
  db: Database,
  context: Pick<
    MeteredCallContext,
    'tenantId' | 'userId' | 'operation' | 'estimatedCostUsd' | 'limits'
  >,
): Promise<Reservation | null> {
  if (!hasLimits(context.limits)) return null;
  const result = await withTenantContext(db, { tenantId: context.tenantId }, async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`cost:${context.tenantId}`}, 0))`,
    );
    // Calls that died mid-flight stop holding budget once their reservation expires.
    await tx
      .delete(costReservations)
      .where(
        and(
          eq(costReservations.tenantId, context.tenantId),
          lte(costReservations.expiresAt, sql`now()`),
        ),
      );
    const scope = await exceededScope(tx, context);
    if (scope) return { scope };
    const [row] = await tx
      .insert(costReservations)
      .values({
        tenantId: context.tenantId,
        userId: context.userId ?? null,
        operation: context.operation,
        amountUsd: context.estimatedCostUsd.toFixed(6),
        expiresAt: new Date(Date.now() + RESERVATION_TTL_MS),
      })
      .returning({ id: costReservations.id });
    if (!row) throw new Error('The reservation was not saved');
    return { id: row.id };
  });
  if ('scope' in result) throw new CostLimitExceededError(result.scope);
  return { id: result.id, tenantId: context.tenantId };
}

/** Gives back a reservation whose call failed before its usage was recorded. */
export async function releaseBudget(db: Database, reservation: Reservation | null): Promise<void> {
  if (!reservation) return;
  await withTenantContext(db, { tenantId: reservation.tenantId }, (tx) =>
    tx.delete(costReservations).where(eq(costReservations.id, reservation.id)),
  );
}

/**
 * The only way to make a paid AI call (CLAUDE.md rule 5): reserves the call's estimate within
 * the monthly cost limit first, then records its tokens, cost and latency in usage_events,
 * releasing the reservation in the same transaction (or on failure). Reserving and recording
 * are separate short transactions, so no database connection waits on the provider.
 */
export async function meteredCall<T>(
  db: Database,
  context: MeteredCallContext,
  call: () => Promise<MeteredOutcome<T>>,
): Promise<T> {
  const reservation = await reserveBudget(db, context);

  const started = performance.now();
  let outcome: MeteredOutcome<T>;
  try {
    outcome = await call();
  } catch (error) {
    await releaseBudget(db, reservation);
    throw error;
  }
  await recordUsage(
    db,
    context,
    {
      inputTokens: outcome.inputTokens,
      outputTokens: outcome.outputTokens ?? 0,
      costUsd:
        outcome.costUsd ?? inputCostUsd(context.provider, context.model, outcome.inputTokens),
      latencyMs: Math.round(performance.now() - started),
      metadata: outcome.metadata,
    },
    reservation,
  );
  return outcome.value;
}

export interface RecordedUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  metadata?: Record<string, unknown> | undefined;
}

/**
 * Records one paid call in usage_events (append-only) and releases its reservation in the
 * same transaction, so its cost moves from reserved to spent at once. `meteredCall` does it
 * for calls that return once; a streamed call records when its stream ends.
 */
export async function recordUsage(
  db: Database,
  context: MeteredCallContext,
  usage: RecordedUsage,
  reservation?: Reservation | null,
): Promise<void> {
  await withTenantContext(
    db,
    { tenantId: context.tenantId, userId: context.userId ?? undefined },
    async (tx) => {
      if (reservation) {
        await tx.delete(costReservations).where(eq(costReservations.id, reservation.id));
      }
      await tx.insert(usageEvents).values({
        tenantId: context.tenantId,
        userId: context.userId ?? null,
        operation: context.operation,
        provider: context.provider,
        model: context.model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        costUsd: usage.costUsd.toFixed(6),
        latencyMs: usage.latencyMs,
        metadata: { ...usageScope.getStore(), ...context.metadata, ...usage.metadata },
      });
    },
  );
}
