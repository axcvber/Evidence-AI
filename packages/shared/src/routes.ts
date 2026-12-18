/**
 * Paths of the web app's pages, used by the web app (links, redirects, Better Auth callback
 * URLs) and by the API (links in emails). Paths with parameters are functions; add query
 * strings with `withQuery`. Keep in sync with apps/web/src/app, and with the `matcher` in
 * apps/web/src/proxy.ts, which Next.js requires to be literal strings.
 */
export const ROUTES = {
  /** The public landing page. */
  HOME: '/',
  /** The way into the app: the active workspace, onboarding, or sign-in. */
  APP: '/app',
  SITE_ACCESS: '/access',
  LOGIN: '/login',
  SIGNUP: '/signup',
  FORGOT_PASSWORD: '/forgot-password',
  RESET_PASSWORD: '/reset-password',
  VERIFY_EMAIL: '/verify-email',
  ONBOARDING: '/onboarding',
  INVITATIONS: '/invitations',
  INVITE: (invitationId: string) => `/invite/${encodeURIComponent(invitationId)}`,
  ACCOUNT: {
    ROOT: '/account',
    PROFILE: '/account/profile',
    SECURITY: '/account/security',
    SESSIONS: '/account/sessions',
    DELETE: '/account/delete',
  },
  WORKSPACE: (slug: string) => {
    const root = `/w/${encodeURIComponent(slug)}`;
    return {
      ROOT: root,
      ASK: `${root}/ask`,
      HISTORY: `${root}/history`,
      SEARCH: `${root}/search`,
      DOCUMENTS: `${root}/documents`,
      DOCUMENT: (documentId: string) => `${root}/documents/${encodeURIComponent(documentId)}`,
      EVALS: `${root}/evals`,
      EVAL_RUN: (runId: string) => `${root}/evals/runs/${encodeURIComponent(runId)}`,
      EVAL_SET: (setId: string) => `${root}/evals/sets/${encodeURIComponent(setId)}`,
      /** With `?base=<run>&target=<run>` (withQuery). */
      EVAL_COMPARE: `${root}/evals/compare`,
      SETTINGS: {
        WORKSPACE: `${root}/settings/workspace`,
        MEMBERS: `${root}/settings/members`,
        GROUPS: `${root}/settings/groups`,
        ACCESS: `${root}/settings/access`,
        USAGE: `${root}/settings/usage`,
      },
    };
  },
} as const;

export type WorkspaceRoutes = ReturnType<typeof ROUTES.WORKSPACE>;

/** `path` with a query string; undefined values are left out and values are encoded. */
export function withQuery(path: string, query: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, value);
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}
