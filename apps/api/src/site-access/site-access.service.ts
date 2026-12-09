import type { IncomingMessage } from 'node:http';
import type { Database } from '@evidence/db';
import { SITE_ACCESS_COOKIE, signSiteAccess, verifySiteAccess } from '@evidence/shared';
import { Inject, Injectable } from '@nestjs/common';
import { AUTH_DB } from '../auth/auth.constants.js';
import { type ClientIpOptions, createClientIp } from '../common/client-ip.js';
import { RateLimitService } from '../rate-limit/rate-limit.service.js';
import { findActiveCode, isAccessCodeActive } from './access-codes.js';
import { InvalidAccessCodeError, SiteAccessDisabledError } from './site-access.errors.js';

export const SITE_ACCESS_OPTIONS = Symbol('SITE_ACCESS_OPTIONS');

export interface SiteAccessOptions {
  enabled: boolean;
  /** Signs the cookie (SITE_ACCESS_SECRET); required when enabled. */
  secret: string | undefined;
  /** `Secure` cookie (production). */
  secureCookie: boolean;
  /** How long a code's active status is cached per process; tests use 0. */
  cacheMs: number;
  clientIp: ClientIpOptions;
}

/** A revoked code keeps working for at most this long in a process that checked it. */
export const SITE_ACCESS_CACHE_MS = 60_000;

function cookie(value: string, maxAgeSeconds: number, secure: boolean): string {
  return [
    `${SITE_ACCESS_COOKIE}=${value}`,
    'Path=/',
    `Max-Age=${String(maxAgeSeconds)}`,
    'HttpOnly',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/** Reads one cookie from a Cookie header (no parser dependency for a single value). */
function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of header?.split(';') ?? []) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

/**
 * The site access gate (PHASES 5.1). It keeps the demo private; it authorizes nothing: behind
 * it sessions, roles and RLS apply as always.
 */
@Injectable()
export class SiteAccessService {
  private readonly cache = new Map<string, { active: boolean; until: number }>();
  readonly clientIp: (req: IncomingMessage) => string;

  constructor(
    @Inject(SITE_ACCESS_OPTIONS) private readonly options: SiteAccessOptions,
    @Inject(AUTH_DB) private readonly db: Database,
    private readonly rateLimits: RateLimitService,
  ) {
    if (options.enabled && !options.secret) throw new Error('SITE_ACCESS_SECRET is required');
    this.clientIp = createClientIp(options.clientIp);
  }

  get enabled(): boolean {
    return this.options.enabled;
  }

  /** Checks a code typed on the access page and returns the Set-Cookie value for it. */
  async enter(code: string, ip: string): Promise<string> {
    const secret = this.secret();
    await this.rateLimits.consumeForIp('site-access', ip);
    const found = await findActiveCode(this.db, code);
    if (!found) throw new InvalidAccessCodeError();
    const maxAge = Math.floor((found.expiresAt.getTime() - Date.now()) / 1000);
    return cookie(await signSiteAccess(found.id, secret), maxAge, this.options.secureCookie);
  }

  /** Whether the request carries a correctly signed cookie for a code still active. */
  async admits(req: IncomingMessage): Promise<boolean> {
    const codeId = await verifySiteAccess(
      readCookie(req.headers.cookie, SITE_ACCESS_COOKIE),
      this.secret(),
    );
    return codeId !== null && (await this.isActive(codeId));
  }

  /** Set-Cookie value that removes the cookie (sent with every refusal). */
  clearCookie(): string {
    return cookie('', 0, this.options.secureCookie);
  }

  private async isActive(codeId: string): Promise<boolean> {
    const now = Date.now();
    const cached = this.cache.get(codeId);
    if (cached && cached.until > now) return cached.active;
    const active = await isAccessCodeActive(this.db, codeId);
    if (this.options.cacheMs > 0) {
      this.cache.set(codeId, { active, until: now + this.options.cacheMs });
    }
    return active;
  }

  private secret(): string {
    if (!this.options.enabled || !this.options.secret) throw new SiteAccessDisabledError();
    return this.options.secret;
  }
}
