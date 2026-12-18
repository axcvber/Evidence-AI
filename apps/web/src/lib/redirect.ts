import 'server-only';

import { ROUTES } from '@evidence/shared';
import { redirect } from 'next/navigation';
import { getServerSession } from '@/lib/session';

/** Only same-site relative paths are allowed as post-login destinations (no open redirects). */
export function safeRedirectPath(value: string | undefined, fallback: string = ROUTES.APP): string {
  if (!value?.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return fallback;
  return value;
}

// Pages only signed-out visitors need. Not reset-password: its emailed link must work in a
// browser that is still signed in.
const GUEST_ONLY_PATHS: string[] = [ROUTES.LOGIN, ROUTES.SIGNUP, ROUTES.FORGOT_PASSWORD];

/**
 * Sends a signed-in visitor away from a sign-in or sign-up page, to `next` (already checked
 * with safeRedirectPath) or into the app. Pages call it instead of proxy.ts doing it: the proxy only sees
 * that a session cookie exists, and a revoked or expired one would bounce between /login and /app
 * forever.
 */
export async function redirectIfSignedIn(next: string = ROUTES.APP): Promise<void> {
  if (!(await getServerSession())) return;
  const path = new URL(next, 'http://local').pathname;
  redirect(GUEST_ONLY_PATHS.includes(path) ? ROUTES.APP : next);
}
