import { AsyncLocalStorage } from 'node:async_hooks';
import { Transaction } from '@evidence/db';
import { HttpStatus, Injectable } from '@nestjs/common';
import { DomainError } from '../common/domain-error.js';

/** The current request's tenant transaction and the work to run once it has committed. */
export interface TenantTransactionScope {
  tx: Transaction;
  afterCommit: (() => Promise<unknown>)[];
}

/** Set by TenantTransactionInterceptor for each request that has a tenant. */
export const tenantTransactionStorage = new AsyncLocalStorage<TenantTransactionScope>();

/** Tenant data was requested without an active workspace (or a route needs one). */
export class MissingTenantContextError extends DomainError {
  override readonly name = 'MissingTenantContextError';
  readonly status = HttpStatus.FORBIDDEN;
  readonly code = 'NO_ACTIVE_WORKSPACE';

  constructor() {
    super('Select a workspace to continue');
  }
}

/**
 * The only way request handlers reach tenant data. There is deliberately no accessor for
 * the raw pool: queries always run inside the request's tenant transaction, or not at all.
 */
@Injectable()
export class TenantDb {
  get tx(): Transaction {
    return this.scope().tx;
  }

  /**
   * Runs `fn` after the request's transaction commits, and not at all if it rolls back. For side
   * effects others act on, such as queueing a job: a worker must never see a job whose rows
   * don't exist yet. A failure fails the request, though the transaction is already committed.
   */
  afterCommit(fn: () => Promise<unknown>): void {
    this.scope().afterCommit.push(fn);
  }

  private scope(): TenantTransactionScope {
    const scope = tenantTransactionStorage.getStore();
    if (!scope) throw new MissingTenantContextError();
    return scope;
  }
}
