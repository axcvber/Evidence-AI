import {
  accounts,
  Database,
  invitations,
  memberships,
  sessions,
  tenants,
  users,
  verifications,
} from '@evidence/db';
import { redisStorage } from '@better-auth/redis-storage';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { customSession, openAPI } from 'better-auth/plugins';
import { MIN_PASSWORD_LENGTH, ROUTES, withQuery } from '@evidence/shared';
import { Redis } from 'ioredis';
import { EmailSender } from '../../email/email-sender.js';
import type { SocialProviderCredentials } from '../../env.js';
import { AUTH_BASE_PATH } from '../auth.constants.js';
import {
  changeEmailApprovalEmail,
  deleteAccountEmail,
  existingAccountEmail,
  passwordChangedEmail,
  resetPasswordEmail,
  verificationEmail,
} from '../emails/auth-emails.js';
import { assertNotSoleOwner, rejectUnverifiedSocialSignUp } from '../rules/account-rules.js';
import { buildSessionData } from '../session/session-data.js';
import { afterEndpointHook, beforeEndpointHook } from './hooks/endpoint.hooks.js';
import { sessionDatabaseHooks } from './hooks/session.hooks.js';
import { workspaceOrganizationPlugin } from './organization.js';
import { rateLimitOptions } from './rate-limit.js';

export interface AuthOptions {
  /** Drizzle client connected as evidence_auth. */
  db: Database;
  secret: string;
  /** Public origin the browser uses (the web app, which proxies /api/* to this API). */
  baseUrl: string;
  emailSender: EmailSender;
  secureCookies: boolean;
  /** Sessions and rate limits are stored here, shared by every API instance. */
  redis: Redis;
  redisKeyPrefix: string;
  rateLimit: boolean;
  /** Serve Better Auth's own API reference at /api/auth/reference (same switch as /api/docs). */
  openApiReference: boolean;
  clientIp: { header: string; trustedProxies?: string[] | undefined };
  /** Google/GitHub OAuth apps; a provider is enabled only when it is listed here. */
  socialProviders: SocialProviderCredentials;
}

const RESET_PASSWORD_TTL_SECONDS = 60 * 60;
const DELETE_ACCOUNT_TTL_SECONDS = 60 * 60;

export function createAuth(options: AuthOptions) {
  const { emailSender, baseUrl, db } = options;

  return betterAuth({
    appName: 'Evidence AI',
    baseURL: baseUrl,
    basePath: AUTH_BASE_PATH,
    secret: options.secret,
    trustedOrigins: [baseUrl],
    telemetry: { enabled: false },

    // Server-side sessions: an opaque signed token in an HttpOnly cookie, the session itself in
    // Redis (read on every request) with a copy in Postgres that survives a Redis restart.
    // The cookie cache stays off so sign-out and revocation apply on the next request.
    secondaryStorage: redisStorage({ client: options.redis, keyPrefix: options.redisKeyPrefix }),
    session: {
      modelName: 'sessions',
      storeSessionInDatabase: true,
      cookieCache: { enabled: false },
    },
    rateLimit: rateLimitOptions(options.rateLimit),
    // Reset, delete-account and OAuth-state tokens live in Redis; only their hashes are stored,
    // so a Redis dump cannot be used to reset someone's password.
    verification: { modelName: 'verifications', storeIdentifier: 'hashed' },

    database: drizzleAdapter(options.db, {
      provider: 'pg',
      // Multi-step operations (e.g. deleting a workspace: members, invitations, then the
      // workspace) commit or fail as one. The owner guard in migration 0004 relies on it.
      transaction: true,
      schema: { users, sessions, accounts, verifications, tenants, memberships, invitations },
    }),
    user: {
      modelName: 'users',
      // Two steps: the current address approves, then the new address confirms. Only then is
      // the email changed, so a stolen session alone cannot move the account to a new address.
      changeEmail: {
        enabled: true,
        sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
          await emailSender.send(
            changeEmailApprovalEmail({ to: user.email, name: user.name, newEmail, url }),
          );
        },
      },
      // Deletion always needs the link emailed to the account's address, opened while signed in.
      deleteUser: {
        enabled: true,
        deleteTokenExpiresIn: DELETE_ACCOUNT_TTL_SECONDS,
        sendDeleteAccountVerification: async ({ user, token }) => {
          const url = `${baseUrl}${withQuery(ROUTES.ACCOUNT.DELETE, { token })}`;
          await emailSender.send(deleteAccountEmail(user.email, user.name, url));
        },
        beforeDelete: async (user) => {
          await assertNotSoleOwner(db, user.id);
        },
      },
      validateUserInfo: ({ user, source }) => rejectUnverifiedSocialSignUp(user, source),
    },
    account: {
      modelName: 'accounts',
      // Defaults kept on purpose: an OAuth identity links to an existing account only when the
      // provider verified the email and the local account is verified too (no trusted
      // providers), the emails must match, and the last sign-in method cannot be unlinked.
      accountLinking: { enabled: true },
    },
    advanced: {
      database: { generateId: 'uuid' },
      cookiePrefix: 'evidence',
      useSecureCookies: options.secureCookies,
      // Better Auth skips origin and CSRF checks when it detects a test run; keep them on so
      // the integration tests exercise the same checks as production.
      disableOriginCheck: false,
      ipAddress: {
        ipAddressHeaders: [options.clientIp.header],
        ...(options.clientIp.trustedProxies && { trustedProxies: options.clientIp.trustedProxies }),
      },
    },

    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: RESET_PASSWORD_TTL_SECONDS,
      // A reset signs out every device, in case the old password was known to someone else.
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await emailSender.send(resetPasswordEmail(user.email, user.name, url));
      },
      onPasswordReset: async ({ user }) => {
        await emailSender.send(passwordChangedEmail(user.email, user.name));
      },
      // Sign-up answers the same for new and existing emails (no account enumeration); the
      // owner of an existing account is told instead.
      onExistingUserSignUp: async ({ user }) => {
        await emailSender.send(
          existingAccountEmail(user.email, user.name, `${baseUrl}${ROUTES.LOGIN}`),
        );
      },
    },
    socialProviders: options.socialProviders,
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await emailSender.send(verificationEmail(user.email, user.name, url));
      },
    },

    databaseHooks: sessionDatabaseHooks(db),
    hooks: {
      before: beforeEndpointHook({ db, emailSender }),
      after: afterEndpointHook({ db, emailSender }),
    },

    plugins: [
      workspaceOrganizationPlugin({ db, emailSender, baseUrl }),
      // Replaces get-session (and so auth.api.getSession): Better Auth's user and session plus
      // the active workspace with the caller's role, re-checked on every call. See
      // buildSessionData.
      customSession((session) => buildSessionData(db, session)),
      // Listed after the organization plugin so its inferred session fields stay typed.
      ...(options.openApiReference ? [openAPI()] : []),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
