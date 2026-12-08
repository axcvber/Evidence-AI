import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../common/domain-error.js';

/** Also returned for sets in other workspaces: RLS hides them, and we don't say they exist. */
export class EvalSetNotFoundError extends DomainError {
  override readonly name = 'EvalSetNotFoundError';
  readonly status = HttpStatus.NOT_FOUND;
  readonly code = 'EVAL_SET_NOT_FOUND';

  constructor() {
    super('Eval set not found');
  }
}

export class EvalSetExistsError extends DomainError {
  override readonly name = 'EvalSetExistsError';
  readonly status = HttpStatus.CONFLICT;
  readonly code = 'EVAL_SET_EXISTS';

  constructor() {
    super('An eval set with this name already exists in the workspace');
  }
}

/** A case asks as a member of a group the workspace doesn't have. */
export class UnknownEvalGroupError extends DomainError {
  override readonly name = 'UnknownEvalGroupError';
  readonly status = HttpStatus.BAD_REQUEST;
  readonly code = 'UNKNOWN_GROUP';

  override readonly details: { groups: string[] };

  constructor(groups: string[]) {
    super(`These groups don't exist in the workspace: ${groups.join(', ')}`);
    this.details = { groups };
  }
}

export class EvalRunNotFoundError extends DomainError {
  override readonly name = 'EvalRunNotFoundError';
  readonly status = HttpStatus.NOT_FOUND;
  readonly code = 'EVAL_RUN_NOT_FOUND';

  constructor() {
    super('Eval run not found');
  }
}

export class EvalRunsNotComparableError extends DomainError {
  override readonly name = 'EvalRunsNotComparableError';
  readonly status = HttpStatus.BAD_REQUEST;
  readonly code = 'RUNS_NOT_COMPARABLE';

  constructor() {
    super('Only runs of the same eval set can be compared');
  }
}

export class EvalRunActiveError extends DomainError {
  override readonly name = 'EvalRunActiveError';
  readonly status = HttpStatus.CONFLICT;
  readonly code = 'EVAL_RUN_ACTIVE';

  constructor() {
    super("A run that is queued or running can't be deleted; wait until it finishes");
  }
}
