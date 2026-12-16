/** Better Auth's session cookie (`__Secure-` prefixed when cookies are secure, in production). */
export const SESSION_COOKIES = ['evidence.session_token', '__Secure-evidence.session_token'];

/**
 * Whether the visitor has a session cookie: a hint only (it may be expired or revoked), for
 * choosing between links without calling the API.
 */
export function hasSessionCookie(cookies: { has: (name: string) => boolean }): boolean {
  return SESSION_COOKIES.some((name) => cookies.has(name));
}
