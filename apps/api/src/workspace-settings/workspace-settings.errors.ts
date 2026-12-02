import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../common/domain-error.js';

export class ModelNotAvailableError extends DomainError {
  override readonly name = 'ModelNotAvailableError';
  readonly status = HttpStatus.BAD_REQUEST;
  readonly code = 'MODEL_NOT_AVAILABLE';

  constructor() {
    super("That model isn't available: its provider isn't configured on this server.");
  }
}
