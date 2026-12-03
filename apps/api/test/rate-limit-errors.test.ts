import { describe, expect, it } from 'vitest';
import { RateLimitedError, waitText } from '../src/rate-limit/rate-limit.errors.js';

describe('rate limit errors', () => {
  it('says how long to wait in the largest sensible unit', () => {
    expect(waitText(1)).toBe('1 second');
    expect(waitText(45)).toBe('45 seconds');
    expect(waitText(119)).toBe('119 seconds');
    expect(waitText(150)).toBe('3 minutes');
    expect(waitText(5 * 3600 - 10)).toBe('about 5 hours');
  });

  it('carries the scope, the wait and a Retry-After header', () => {
    const error = new RateLimitedError('chat', 'workspace', 30);
    expect(error.status).toBe(429);
    expect(error.details).toEqual({ scope: 'workspace', retryAfterSeconds: 30 });
    expect(error.headers).toEqual({ 'Retry-After': '30' });
    expect(error.message).toBe(
      'This workspace is making too many requests right now. Try again in 30 seconds.',
    );
  });
});
