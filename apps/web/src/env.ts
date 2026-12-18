import { parseEnv } from '@evidence/shared';
import { z } from 'zod';

const serverSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // Where Next forwards /api/* (server-side only; the browser always calls same-origin /api).
    API_URL: z.url({ protocol: /^https?$/ }),
    // The site access gate (PHASES 5.1): on in production unless set to false, off elsewhere
    // unless true. The secret must be the API's SITE_ACCESS_SECRET: the proxy checks the
    // cookie's signature with it before rendering any page.
    SITE_ACCESS_ENABLED: z.stringbool().optional(),
    SITE_ACCESS_SECRET: z.string().min(32).optional(),
    // Origin of the API's S3_ENDPOINT (MinIO locally, the R2 endpoint in production): browsers
    // PUT uploads straight to it, so the Content-Security-Policy's connect-src allows it.
    UPLOAD_ORIGIN: z
      .url({ protocol: /^https?$/ })
      .transform((url) => new URL(url).origin)
      .optional(),
    // Where the landing page's "Request a demo" button emails (mailto). Unset or empty hides the
    // button. Server-side only: it is rendered into the landing page's HTML.
    // The landing page's demo video (a file in a public R2 bucket). Unset or empty: the page
    // shows its poster image instead. Its origin is allowed in the CSP's media-src.
    LANDING_VIDEO_URL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.url({ protocol: /^https?$/ }).optional(),
    ),
    DEMO_REQUEST_EMAIL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.email().optional(),
    ),
  })
  .transform(({ SITE_ACCESS_ENABLED, ...env }) => ({
    ...env,
    SITE_ACCESS_ENABLED: SITE_ACCESS_ENABLED ?? env.NODE_ENV === 'production',
  }))
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && !env.UPLOAD_ORIGIN) {
      ctx.addIssue({
        code: 'custom',
        path: ['UPLOAD_ORIGIN'],
        message: 'Required in production (the origin uploads are sent to)',
      });
    }
    if (env.SITE_ACCESS_ENABLED && !env.SITE_ACCESS_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['SITE_ACCESS_SECRET'],
        message: 'Required when the site access gate is on (SITE_ACCESS_ENABLED)',
      });
    }
  });

export type WebServerEnv = z.output<typeof serverSchema>;

// What next.config reads at build time: the /api rewrite's destination and NODE_ENV. Only these
// are fixed in the build output, so a production image is built without any secret.
const buildSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_URL: z.url({ protocol: /^https?$/ }),
});

/** The variables next.config needs when the app is built (see `buildSchema`). */
export function getBuildEnv(): z.output<typeof buildSchema> {
  return parseEnv(buildSchema, process.env);
}

let cached: WebServerEnv | undefined;

/** Server-only variables. Never import the result into client components. */
export function getServerEnv(): WebServerEnv {
  cached ??= parseEnv(serverSchema, process.env);
  return cached;
}
