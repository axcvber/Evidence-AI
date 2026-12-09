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

export class EvalCandidateNotFoundError extends DomainError {
  override readonly name = 'EvalCandidateNotFoundError';
  readonly status = HttpStatus.NOT_FOUND;
  readonly code = 'EVAL_CANDIDATE_NOT_FOUND';

  constructor() {
    super('Shared answer not found');
  }
}

/** It was already added to a set or dismissed. */
export class EvalCandidateClosedError extends DomainError {
  override readonly name = 'EvalCandidateClosedError';
  readonly status = HttpStatus.CONFLICT;
  readonly code = 'EVAL_CANDIDATE_CLOSED';

  constructor() {
    super('This shared answer was already added to a set or dismissed');
  }
}

/**
 * An evidence quote isn't in the current text of a document with that title that the caller
 * can read (a document they can't read counts as missing: no role bypasses sharing).
 */
export class EvidenceNotFoundError extends DomainError {
  override readonly name = 'EvidenceNotFoundError';
  readonly status = HttpStatus.BAD_REQUEST;
  readonly code = 'EVIDENCE_NOT_FOUND';

  override readonly details: { index: number; document: string };

  constructor(index: number, document: string) {
    super(`Evidence ${String(index + 1)}: the quote isn't in "${document}" (or you can't read it)`);
    this.details = { index, document };
  }
}
