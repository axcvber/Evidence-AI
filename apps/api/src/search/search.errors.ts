import type { CostLimitExceededError, UsageLimitScope } from '@evidence/ai';
import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../common/domain-error.js';

export class SearchNotConfiguredError extends DomainError {
  override readonly name = 'SearchNotConfiguredError';
  readonly status = HttpStatus.SERVICE_UNAVAILABLE;
  readonly code = 'SEARCH_NOT_CONFIGURED';

  constructor() {
    super("Search isn't configured. Ask an administrator to set it up.");
  }
}

/**
 * A monthly AI usage limit is reached, the workspace's or the member's
 * (CostLimitExceededError from packages/ai).
 */
export class CostLimitError extends DomainError {
  override readonly name = 'CostLimitError';
  readonly status = HttpStatus.PAYMENT_REQUIRED;
  readonly code = 'COST_LIMIT_EXCEEDED';
  override readonly details: { scope: UsageLimitScope };

  constructor(error: CostLimitExceededError) {
    super(error.message);
    this.details = { scope: error.scope };
  }
}
