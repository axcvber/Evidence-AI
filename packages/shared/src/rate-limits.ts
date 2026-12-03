/** Requests that cost AI money, rate-limited per member (in a workspace) and per workspace. */
export const rateLimitActions = ['chat', 'search'] as const;
export type RateLimitAction = (typeof rateLimitActions)[number];

/** At most `max` requests in any `windowSeconds` (a sliding window). */
export interface RateWindow {
  max: number;
  windowSeconds: number;
}

/**
 * The windows of one action. The values come from the API's env
 * (`CHAT_RATE_LIMIT_*`, `SEARCH_RATE_LIMIT_*`), the same for every workspace and member.
 */
export interface ActionLimits {
  /** Per member of a workspace: the same person has a separate quota in each workspace. */
  user: RateWindow[];
  /** Shared by everyone in the workspace. */
  workspace: RateWindow[];
}
