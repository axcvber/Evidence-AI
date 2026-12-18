// The web app's Content-Security-Policy (PHASES 5.2), set per request by proxy.ts with a fresh
// nonce; Next adds the nonce to its own scripts. Only scripts carrying it run ('strict-dynamic'
// lets them load the app's chunks), so injected markup can't run code in a user's session.

export interface CspOptions {
  /** `next dev`: React needs eval there for its debugging information. */
  dev: boolean;
  /** Where browsers PUT uploads (S3/R2), the one other origin they may connect to. */
  uploadOrigin: string | undefined;
  /** Where the landing page's demo video is served from (a public R2 bucket). */
  mediaOrigin?: string | undefined;
}

/** A random, single-use nonce (base64 of 16 random bytes). */
export function createNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}

export function contentSecurityPolicy(nonce: string, options: CspOptions): string {
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(options.dev ? ["'unsafe-eval'"] : []),
    ],
    // Inline styles are allowed: Radix, sonner and Next write `style` attributes into the
    // markup, and those can't carry a nonce. Styles can't run code; scripts stay nonce-only.
    'style-src': ["'self'", "'unsafe-inline'"],
    'connect-src': ["'self'", ...(options.uploadOrigin ? [options.uploadOrigin] : [])],
    'img-src': ["'self'", 'data:', 'blob:'],
    'media-src': ["'self'", ...(options.mediaOrigin ? [options.mediaOrigin] : [])],
    'font-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(' ')}`)
    .join('; ');
}
