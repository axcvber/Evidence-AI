import type { Database } from '@evidence/db';
import { withTenantContext } from '@evidence/db';
import type { TenantContext } from '@evidence/shared';
import { TenantTransactionScope, tenantTransactionStorage } from './tenant-db.js';

/**
 * Runs `fn` the way a request runs: in one transaction with the tenant set (so RLS scopes
 * every query), with `TenantDb` pointing at it, and the `afterCommit` callbacks run only once
 * it has committed. Used by the request interceptor and by scripts that call the services.
 */
export async function runInTenantTransaction<T>(
  db: Database,
  context: TenantContext,
  fn: () => Promise<T>,
): Promise<T> {
  const afterCommit: TenantTransactionScope['afterCommit'] = [];
  const result = await withTenantContext(db, context, (tx) =>
    tenantTransactionStorage.run({ tx, afterCommit }, fn),
  );
  // Committed: only now may others see the effects (see TenantDb.afterCommit).
  for (const callback of afterCommit) await callback();
  return result;
}
