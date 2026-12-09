import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../common/domain-error.js';

/** Unknown, expired or revoked: the visitor isn't told which. */
export class InvalidAccessCodeError extends DomainError {
  override readonly name = 'InvalidAccessCodeError';
  readonly status = HttpStatus.BAD_REQUEST;
  readonly code = 'INVALID_ACCESS_CODE';

  constructor() {
    super("That access code isn't valid. Check it, or ask for a new one.");
  }
}

export class SiteAccessDisabledError extends DomainError {
  override readonly name = 'SiteAccessDisabledError';
  readonly status = HttpStatus.NOT_FOUND;
  readonly code = 'SITE_ACCESS_DISABLED';

  constructor() {
    super('This site has no access gate.');
  }
}
