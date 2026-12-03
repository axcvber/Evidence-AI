import type { RateLimitAction } from '@evidence/shared';
import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../common/domain-error.js';

export type RateLimitScope = 'user' | 'workspace';

const doing: Record<RateLimitAction, string> = {
  chat: 'asking questions',
  search: 'searching',
};

/** "20 seconds", "3 minutes", "about 5 hours". */
export function waitText(seconds: number): string {
  if (seconds < 120) return `${String(seconds)} ${seconds === 1 ? 'second' : 'seconds'}`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 120) return `${String(minutes)} minutes`;
  return `about ${String(Math.ceil(minutes / 60))} hours`;
}

/** Too many requests in a window, from this member or from the whole workspace. */
export class RateLimitedError extends DomainError {
  override readonly name = 'RateLimitedError';
  readonly status = HttpStatus.TOO_MANY_REQUESTS;
  readonly code = 'RATE_LIMITED';
  override readonly details: { scope: RateLimitScope; retryAfterSeconds: number };
  override readonly headers: Record<string, string>;

  constructor(action: RateLimitAction, scope: RateLimitScope, retryAfterSeconds: number) {
    super(
      scope === 'user'
        ? `You're ${doing[action]} too quickly. Try again in ${waitText(retryAfterSeconds)}.`
        : `This workspace is making too many requests right now. Try again in ${waitText(retryAfterSeconds)}.`,
    );
    this.details = { scope, retryAfterSeconds };
    this.headers = { 'Retry-After': String(retryAfterSeconds) };
  }
}

/** Redis can't be reached: refuse rather than let requests through unlimited (fail closed). */
export class RateLimitUnavailableError extends DomainError {
  override readonly name = 'RateLimitUnavailableError';
  readonly status = HttpStatus.SERVICE_UNAVAILABLE;
  readonly code = 'RATE_LIMIT_UNAVAILABLE';

  constructor() {
    super('This is temporarily unavailable. Please try again in a moment.');
  }
}
