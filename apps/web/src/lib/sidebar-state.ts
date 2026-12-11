/**
 * The cookie where the sidebar keeps its expanded or collapsed state ("true" / "false"). The
 * sidebar writes it in the browser; the workspace layout reads it on the server, so a reload
 * renders the sidebar as it was left.
 */
export const SIDEBAR_COOKIE_NAME = 'sidebar_state';

/** Expanded unless the cookie says collapsed (no cookie yet: expanded). */
export function sidebarOpenFromCookie(value: string | undefined): boolean {
  return value !== 'false';
}
