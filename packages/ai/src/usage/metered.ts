import { AsyncLocalStorage } from 'node:async_hooks';
import { Database, usageEvents, withTenantContext } from '@evidence/db';
import { sql } from 'drizzle-orm';
import { inputCostUsd } from './pricing.js';

/** The workspace has spent its monthly AI budget; the message is shown to users. */
export class CostLimitExceededError extends Error {
  override readonly name = 'CostLimitExceededError';

  constructor() {
    super(
      'This workspace has reached its monthly AI cost limit. An admin can raise it in the workspace settings.',
    );
  }
}

export interface MeteredCallContext {
  tenantId: string;
  /** Who caused the call; null for system work. */
  userId?: string | null | undefined;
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

/**
 * Throws unless this month's spend (calendar month, UTC) plus `estimate` stays within the
 * workspace's monthly limit. Runs in a tenant transaction, so RLS scopes both tables.
 */
export async function assertWithinLimit(
  db: Database,
  context: { tenantId: string; estimatedCostUsd: number },
): Promise<void> {
  const exceeded = await withTenantContext(db, { tenantId: context.tenantId }, async (tx) => {
    const result = await tx.execute<{ exceeded: boolean }>(sql`
      select coalesce(sum(u.cost_usd), 0) + ${context.estimatedCostUsd}::numeric
               > t.monthly_cost_limit_usd as exceeded
      from tenants t
      left join usage_events u
        on u.tenant_id = t.id
       and u.created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'
      where t.id = ${context.tenantId}
      group by t.monthly_cost_limit_usd
    `);
    // No row means the tenant isn't visible: never spend for it.
    return result.rows[0]?.exceeded ?? true;
  });
  if (exceeded) throw new CostLimitExceededError();
}

/**
 * The only way to make a paid AI call (CLAUDE.md rule 5): checks the monthly cost limit first,
 * then records the call's tokens, cost and latency in usage_events. The check and the record
 * are separate short transactions, so no database connection waits on the provider.
 * Concurrent calls can each pass the check, so the limit can be exceeded by at most the calls
 * in flight at that moment.
 */
export async function meteredCall<T>(
  db: Database,
  context: MeteredCallContext,
  call: () => Promise<MeteredOutcome<T>>,
): Promise<T> {
  await assertWithinLimit(db, context);

  const started = performance.now();
  const outcome = await call();
  await recordUsage(db, context, {
    inputTokens: outcome.inputTokens,
    outputTokens: outcome.outputTokens ?? 0,
    costUsd: outcome.costUsd ?? inputCostUsd(context.provider, context.model, outcome.inputTokens),
    latencyMs: Math.round(performance.now() - started),
    metadata: outcome.metadata,
  });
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
 * Records one paid call in usage_events (append-only). `meteredCall` does it for calls that
 * return once; a streamed call records when its stream ends.
 */
export async function recordUsage(
  db: Database,
  context: MeteredCallContext,
  usage: RecordedUsage,
): Promise<void> {
  await withTenantContext(
    db,
    { tenantId: context.tenantId, userId: context.userId ?? undefined },
    (tx) =>
      tx.insert(usageEvents).values({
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
      }),
  );
}
