import type { ActionLimits, RateLimitAction } from '@evidence/shared';
import {
  aiEnvIssues,
  aiEnvSchema,
  MIN_PASSWORD_LENGTH,
  missingUsageLimits,
  parseEnv,
  serverEnvSchema,
  SocialProviderId,
} from '@evidence/shared';
import { z } from 'zod';

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });
const httpUrl = z.url({ protocol: /^https?$/ });

// `address@domain` or `Display Name <address@domain>`; the domain must be verified in Resend.
const emailSender = z.string().refine((value) => {
  const address = /^[^<>]*<([^<>]+)>$/.exec(value.trim())?.[1] ?? value.trim();
  return z.email().safeParse(address).success;
}, 'Use "address@domain" or "Name <address@domain>"');

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

/** Requests allowed in one rate-limit window. */
const rateLimit = (fallback: number) =>
  z.coerce.number().int().min(1).max(1_000_000).default(fallback);

/** An API key that may be left empty in the env file (empty counts as unset). */

export const apiEnvSchema = serverEnvSchema
  .extend({
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    // Swagger UI exposes the full API surface, so it is off in production unless enabled explicitly.
    API_DOCS_ENABLED: z.stringbool().optional(),
    // Canned /api/dev-mocks/* endpoints for features from later phases; never in production.
    DEV_MOCKS_ENABLED: z.stringbool().optional(),

    // Better Auth connects as evidence_auth: auth tables only (see packages/db/src/schema/rls.ts).
    AUTH_DATABASE_URL: postgresUrl,
    BETTER_AUTH_SECRET: z.string().min(32),
    // Public origin the browser uses. The web app proxies /api/* to this API, so it is the web origin.
    BETTER_AUTH_URL: httpUrl,

    // The site access gate in front of every page and API route (PHASES 5.1): on in
    // production unless set to false, off elsewhere unless true. The secret signs the gate's
    // cookie; the web app needs the same one.
    SITE_ACCESS_ENABLED: z.stringbool().optional(),
    SITE_ACCESS_SECRET: z.string().min(32).optional(),

    // BullMQ queues live in Redis under this prefix; the worker must use the same one.
    QUEUE_PREFIX: z.string().min(1).default('evidence:queue'),
    // Sessions and auth rate limits live in Redis under this prefix.
    AUTH_REDIS_KEY_PREFIX: z.string().min(1).default('evidence:auth:'),
    // Rate limiting of /api/auth/* is on everywhere except tests, and cannot be turned off in production.
    AUTH_RATE_LIMIT_ENABLED: z.stringbool().optional(),
    // Chat and search rate limits (per member and per workspace) and the query embedding
    // cache live in Redis under this prefix.
    REDIS_KEY_PREFIX: z.string().min(1).default('evidence:'),
    // Chat and search rate limits (requests per window, not spend: see MONTHLY_USAGE_LIMIT_USD):
    // on in production, where they can't be turned off; off elsewhere unless set to true.
    RATE_LIMIT_ENABLED: z.stringbool().optional(),
    // Their windows, the same for every workspace and member. A request counts against every
    // window of its action; a refused one counts against none.
    CHAT_RATE_LIMIT_MEMBER_PER_MINUTE: rateLimit(5),
    CHAT_RATE_LIMIT_MEMBER_PER_DAY: rateLimit(25),
    CHAT_RATE_LIMIT_WORKSPACE_PER_MINUTE: rateLimit(30),
    SEARCH_RATE_LIMIT_MEMBER_PER_MINUTE: rateLimit(20),
    SEARCH_RATE_LIMIT_WORKSPACE_PER_MINUTE: rateLimit(100),
    // Header carrying the client IP for rate limits and session records, and the proxy hops
    // that may appear in it (comma-separated IPs or CIDRs). Both are set explicitly in
    // production, where the header depends on the load balancer in front of the API.
    CLIENT_IP_HEADER: z.string().min(1).optional(),
    TRUSTED_PROXIES: z
      .string()
      .optional()
      .transform((value) =>
        value
          ?.split(',')
          .map((entry) => entry.trim())
          .filter(Boolean),
      ),

    RESEND_API_KEY: z.string().startsWith('re_').optional(),
    EMAIL_FROM: emailSender,
    // How email leaves the API: `resend`, `console` (logged) or `outbox` (JSON files in
    // EMAIL_OUTBOX_DIR, read by the end-to-end tests). Defaults to resend when a key is set,
    // otherwise console. Production only allows resend.
    EMAIL_TRANSPORT: z.enum(['resend', 'console', 'outbox']).optional(),
    EMAIL_OUTBOX_DIR: z.string().min(1).optional(),

    // AI providers (embeddings, rerank, chat models): `aiEnvSchema` in packages/shared.
    ...aiEnvSchema.shape,

    // Password of the demo accounts made by `pnpm db:seed`; required to run it in production.
    DEMO_SEED_PASSWORD: z.string().min(MIN_PASSWORD_LENGTH).optional(),

    // Social sign-in. Each provider is on only when both its client ID and secret are set.
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    GITHUB_CLIENT_ID: z.string().min(1).optional(),
    GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
  })
  .superRefine((env, ctx) => {
    for (const name of missingUsageLimits(env)) {
      ctx.addIssue({ code: 'custom', path: [name], message: 'Required in production' });
    }
    for (const provider of ['GOOGLE', 'GITHUB'] as const) {
      const id = env[`${provider}_CLIENT_ID`];
      const secret = env[`${provider}_CLIENT_SECRET`];
      if (Boolean(id) !== Boolean(secret)) {
        ctx.addIssue({
          code: 'custom',
          path: [id ? `${provider}_CLIENT_SECRET` : `${provider}_CLIENT_ID`],
          message: `Set both ${provider}_CLIENT_ID and ${provider}_CLIENT_SECRET, or neither`,
        });
      }
    }
    // Without a key, emails are only logged; that must never happen in production.
    if (env.NODE_ENV === 'production' && !env.RESEND_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'Required in production',
      });
    }
    if (env.NODE_ENV === 'production' && env.EMAIL_TRANSPORT && env.EMAIL_TRANSPORT !== 'resend') {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_TRANSPORT'],
        message: 'Only resend is allowed in production',
      });
    }
    if (env.EMAIL_TRANSPORT === 'outbox' && !env.EMAIL_OUTBOX_DIR) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_OUTBOX_DIR'],
        message: 'Required when EMAIL_TRANSPORT is outbox',
      });
    }
    if (env.EMAIL_TRANSPORT === 'resend' && !env.RESEND_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'Required when EMAIL_TRANSPORT is resend',
      });
    }
    for (const issue of aiEnvIssues(env)) ctx.addIssue({ code: 'custom', ...issue });
    if (env.NODE_ENV === 'production' && !env.CLIENT_IP_HEADER) {
      ctx.addIssue({
        code: 'custom',
        path: ['CLIENT_IP_HEADER'],
        message: 'Required in production (the header your load balancer sets)',
      });
    }
    if (env.NODE_ENV === 'production' && env.DEV_MOCKS_ENABLED === true) {
      ctx.addIssue({
        code: 'custom',
        path: ['DEV_MOCKS_ENABLED'],
        message: 'Dev mocks cannot run in production',
      });
    }
    if (siteAccessEnabled(env) && !env.SITE_ACCESS_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['SITE_ACCESS_SECRET'],
        message: 'Required when the site access gate is on (SITE_ACCESS_ENABLED)',
      });
    }
    for (const name of ['AUTH_RATE_LIMIT_ENABLED', 'RATE_LIMIT_ENABLED'] as const) {
      if (env.NODE_ENV === 'production' && env[name] === false) {
        ctx.addIssue({ code: 'custom', path: [name], message: 'Cannot be disabled in production' });
      }
    }
  });

export type ApiEnv = z.output<typeof apiEnvSchema>;

export function loadApiEnv(source: NodeJS.ProcessEnv = process.env): ApiEnv {
  return parseEnv(apiEnvSchema, source);
}

export function apiDocsEnabled(env: Pick<ApiEnv, 'NODE_ENV' | 'API_DOCS_ENABLED'>): boolean {
  return env.API_DOCS_ENABLED ?? env.NODE_ENV !== 'production';
}

export function authRateLimitEnabled(
  env: Pick<ApiEnv, 'NODE_ENV' | 'AUTH_RATE_LIMIT_ENABLED'>,
): boolean {
  return env.AUTH_RATE_LIMIT_ENABLED ?? env.NODE_ENV !== 'test';
}

export function siteAccessEnabled(env: Pick<ApiEnv, 'NODE_ENV' | 'SITE_ACCESS_ENABLED'>): boolean {
  return env.SITE_ACCESS_ENABLED ?? env.NODE_ENV === 'production';
}

export function rateLimitEnabled(env: Pick<ApiEnv, 'NODE_ENV' | 'RATE_LIMIT_ENABLED'>): boolean {
  return env.RATE_LIMIT_ENABLED ?? env.NODE_ENV === 'production';
}

/** The chat and search rate limits from the env. */
export function rateLimitsFromEnv(env: ApiEnv): Record<RateLimitAction, ActionLimits> {
  return {
    chat: {
      user: [
        { max: env.CHAT_RATE_LIMIT_MEMBER_PER_MINUTE, windowSeconds: MINUTE },
        { max: env.CHAT_RATE_LIMIT_MEMBER_PER_DAY, windowSeconds: DAY },
      ],
      workspace: [{ max: env.CHAT_RATE_LIMIT_WORKSPACE_PER_MINUTE, windowSeconds: MINUTE }],
    },
    search: {
      user: [{ max: env.SEARCH_RATE_LIMIT_MEMBER_PER_MINUTE, windowSeconds: MINUTE }],
      workspace: [{ max: env.SEARCH_RATE_LIMIT_WORKSPACE_PER_MINUTE, windowSeconds: MINUTE }],
    },
  };
}

export type SocialProviderCredentials = Partial<
  Record<SocialProviderId, { clientId: string; clientSecret: string }>
>;

/** OAuth credentials for each social provider that is fully configured. */
export function socialProviderCredentials(env: ApiEnv): SocialProviderCredentials {
  const credentials: SocialProviderCredentials = {};
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    credentials.google = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
  }
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    credentials.github = { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET };
  }
  return credentials;
}

export function emailTransport(
  env: Pick<ApiEnv, 'EMAIL_TRANSPORT' | 'RESEND_API_KEY'>,
): 'resend' | 'console' | 'outbox' {
  return env.EMAIL_TRANSPORT ?? (env.RESEND_API_KEY ? 'resend' : 'console');
}

export function devMocksEnabled(env: Pick<ApiEnv, 'NODE_ENV' | 'DEV_MOCKS_ENABLED'>): boolean {
  return env.NODE_ENV !== 'production' && (env.DEV_MOCKS_ENABLED ?? true);
}

export { rerankerKind } from '@evidence/shared';
