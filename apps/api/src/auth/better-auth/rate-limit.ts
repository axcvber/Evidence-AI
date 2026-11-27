import type { BetterAuthOptions } from 'better-auth';

/** Per client IP, stored in Redis so every API instance shares the counters. */
export function rateLimitOptions(enabled: boolean): BetterAuthOptions['rateLimit'] {
  return {
    enabled,
    storage: 'secondary-storage',
    window: 60,
    max: 100,
    // Credential and email-sending endpoints get much tighter limits per client IP.
    customRules: {
      '/sign-in/email': { window: 60, max: 10 },
      '/sign-up/email': { window: 60, max: 5 },
      '/send-verification-email': { window: 60, max: 3 },
      '/request-password-reset': { window: 60, max: 3 },
      '/reset-password': { window: 60, max: 10 },
      '/change-password': { window: 60, max: 5 },
      '/change-email': { window: 60, max: 3 },
      '/delete-user': { window: 60, max: 3 },
      // Read-only, and Next.js Server Components call it for every visitor from one server
      // address, which would share a single bucket and fail with 429 under normal traffic.
      // It guards nothing guessable (the session token is random), like the Nest routes.
      '/get-session': false,
    },
  };
}
