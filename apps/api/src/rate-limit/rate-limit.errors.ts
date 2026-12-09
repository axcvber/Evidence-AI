import type { RateLimitAction } from '@evidence/shared';
import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../common/domain-error.js';

/** Per member, per workspace, or per client IP (requests made before anyone signs in). */
export type RateLimitScope = 'user' | 'workspace' | 'ip';

/** The env-configured actions, plus per-IP ones with fixed limits (`IP_RATE_LIMITS`). */
export type LimitedAction = RateLimitAction | 'site-access';

const doing: Record<LimitedAction, string> = {
  chat: 'asking questions',
  search: 'searching',
  'site-access': 'trying access codes',
};

/** "20 seconds", "3 minutes", "about 5 hours". */
export function waitText(seconds: number): string {
  if (seconds < 120) return `${String(seconds)} ${seconds === 1 ? 'second' : 'seconds'}`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 120) return `${String(minutes)} minutes`;
  return `about ${String(Math.ceil(minutes / 60))} hours`;
}

/** Too many requests in a window, from this member, the whole workspace or one IP. */
export class RateLimitedError extends DomainError {
  override readonly name = 'RateLimitedError';
  readonly status = HttpStatus.TOO_MANY_REQUESTS;
  readonly code = 'RATE_LIMITED';
  override readonly details: { scope: RateLimitScope; retryAfterSeconds: number };
  override readonly headers: Record<string, string>;

  constructor(action: LimitedAction, scope: RateLimitScope, retryAfterSeconds: number) {
    super(
      scope === 'workspace'
        ? `This workspace is making too many requests right now. Try again in ${waitText(retryAfterSeconds)}.`
        : `You're ${doing[action]} too quickly. Try again in ${waitText(retryAfterSeconds)}.`,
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
