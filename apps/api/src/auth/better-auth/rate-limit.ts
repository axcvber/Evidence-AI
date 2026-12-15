import type { BetterAuthOptions } from 'better-auth';

/** get-session calls allowed per client IP per minute. */
export const GET_SESSION_PER_MINUTE = 120;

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
      // Invite and the Members page's Resend: each call emails someone outside the workspace.
      '/organization/invite-member': { window: 60, max: 10 },
      // Called on every page load and focus, so generous. The web server forwards the
      // visitor's X-Forwarded-For on its own calls (getServerSession, serverApi), so each
      // visitor has their own bucket rather than sharing the web server's address.
      '/get-session': { window: 60, max: GET_SESSION_PER_MINUTE },
    },
  };
}
