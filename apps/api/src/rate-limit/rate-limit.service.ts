import { randomUUID } from 'node:crypto';
import type { ActionLimits, RateLimitAction } from '@evidence/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';
import {
  RateLimitedError,
  RateLimitScope,
  RateLimitUnavailableError,
} from './rate-limit.errors.js';

export const RATE_LIMIT_OPTIONS = Symbol('RATE_LIMIT_OPTIONS');

export interface RateLimitOptions {
  enabled: boolean;
  /** Prefix of every key, e.g. `evidence:` (tests use a unique one). */
  keyPrefix: string;
  /** The windows of each action (from the env: CHAT_RATE_LIMIT_*, SEARCH_RATE_LIMIT_*). */
  limits: Record<RateLimitAction, ActionLimits>;
}

/**
 * Sliding-window logs in sorted sets, all checked and updated in one atomic script: the request
 * is added to every window only if every window has room, so a refused request uses no quota.
 * KEYS: one per window. ARGV: now (ms), member, then max and window (ms) per key.
 * Returns -1 when allowed, else the index of the window that frees up last and its wait (ms).
 */
const SLIDING_WINDOWS = `
local now = tonumber(ARGV[1])
local member = ARGV[2]
local refused, wait = -1, 0
for i, key in ipairs(KEYS) do
  local max = tonumber(ARGV[1 + i * 2])
  local window = tonumber(ARGV[2 + i * 2])
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
  if redis.call('ZCARD', key) >= max then
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    local frees = tonumber(oldest[2]) + window - now
    if frees > wait then refused, wait = i - 1, frees end
  end
end
if refused >= 0 then return {refused, wait} end
for i, key in ipairs(KEYS) do
  redis.call('ZADD', key, now, member)
  redis.call('PEXPIRE', key, tonumber(ARGV[2 + i * 2]))
end
return {-1, 0}
`;

interface Window {
  key: string;
  scope: RateLimitScope;
  max: number;
  windowMs: number;
}

/** Per-member and per-workspace limits on requests that cost AI money (Redis, all instances). */
@Injectable()
export class RateLimitService {
  private readonly logger = new Logger(RateLimitService.name);

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(RATE_LIMIT_OPTIONS) private readonly options: RateLimitOptions,
  ) {}

  /** Counts one request, or throws RateLimitedError (429) without counting it. */
  async consume(action: RateLimitAction, tenantId: string, userId: string): Promise<void> {
    if (!this.options.enabled) return;
    const windows = this.windowsOf(action, tenantId, userId);
    let result: [number, number];
    try {
      result = (await this.redis.eval(
        SLIDING_WINDOWS,
        windows.length,
        ...windows.map((w) => w.key),
        Date.now(),
        randomUUID(),
        ...windows.flatMap((w) => [w.max, w.windowMs]),
      )) as [number, number];
    } catch (error) {
      this.logger.error(
        `Rate limit check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new RateLimitUnavailableError();
    }
    const [refused, waitMs] = result;
    const window = windows[refused];
    if (refused >= 0 && window) {
      throw new RateLimitedError(action, window.scope, Math.max(1, Math.ceil(waitMs / 1000)));
    }
  }

  private windowsOf(action: RateLimitAction, tenantId: string, userId: string): Window[] {
    const limits = this.options.limits[action];
    const base = `${this.options.keyPrefix}ratelimit:${action}`;
    const of = (scope: RateLimitScope, owner: string) =>
      limits[scope].map((w) => ({
        key: `${base}:${scope}:${owner}:${String(w.windowSeconds)}`,
        scope,
        max: w.max,
        windowMs: w.windowSeconds * 1000,
      }));
    return [...of('user', `${tenantId}:${userId}`), ...of('workspace', tenantId)];
  }
}
