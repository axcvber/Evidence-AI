// The site access gate (PHASES 5.1): an access code, entered once, puts a signed cookie in the
// browser. The web proxy checks its signature before rendering any page; the API checks it and
// that its code is still active before any route. Web Crypto only, so the same code runs in the
// Next proxy, the API, the CLI and the e2e setup.

/** Name of the cookie holding `<codeId>.<signature>`. */
export const SITE_ACCESS_COOKIE = 'evidence.site_access';

/** Response header the API adds when it refuses a request for lack of access. */
export const SITE_ACCESS_HEADER = 'x-site-access';

export const SITE_ACCESS_REQUIRED = 'SITE_ACCESS_REQUIRED';

/** The longest a code may be valid for, and the default. */
export const SITE_ACCESS_MAX_DAYS = 365;
export const SITE_ACCESS_DEFAULT_DAYS = 30;

const encoder = new TextEncoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function base64url(bytes: ArrayBuffer): string {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmac(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return base64url(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}

/** Compares without stopping at the first difference, so timing says nothing about the value. */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The cookie value for a code: its id and an HMAC of the id. */
export async function signSiteAccess(codeId: string, secret: string): Promise<string> {
  return `${codeId}.${await hmac(codeId, secret)}`;
}

/** The code id in a cookie whose signature is valid, else null. Says nothing about revocation. */
export async function verifySiteAccess(
  cookie: string | undefined,
  secret: string,
): Promise<string | null> {
  if (!cookie) return null;
  const dot = cookie.indexOf('.');
  if (dot < 0) return null;
  const codeId = cookie.slice(0, dot);
  if (!UUID.test(codeId)) return null;
  const expected = await hmac(codeId, secret);
  return constantTimeEqual(cookie.slice(dot + 1), expected) ? codeId : null;
}

/** What the database stores for a code: hex SHA-256 of the code, trimmed, any case. */
export async function hashAccessCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(code.trim().toUpperCase()));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Crockford base32: no I, L, O or U, so a code read aloud or retyped is hard to get wrong.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A new random code, `XXXX-XXXX-XXXX-XXXX` (80 bits). */
export function generateAccessCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const chars = [...bytes].map((b) => ALPHABET[b % 32]).join('');
  return [0, 4, 8, 12].map((start) => chars.slice(start, start + 4)).join('-');
}
