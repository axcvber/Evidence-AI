import { ApiError } from './api-error';

export const API_UNAVAILABLE = 'API_UNAVAILABLE';

/**
 * The API couldn't be reached at all (not running, restarting, network down): `fetch` itself
 * failed, so there is no response to read. Shown to users as a temporary problem.
 */
export function apiUnavailable(target: string, cause: unknown): ApiError {
  const reason = cause instanceof Error ? (causeCode(cause) ?? cause.message) : String(cause);
  const error = new ApiError(
    503,
    API_UNAVAILABLE,
    "Can't reach the server. It may be restarting; try again in a moment.",
    { target, reason },
  );
  error.cause = cause;
  return error;
}

/** Node's fetch reports "fetch failed" with the real reason (e.g. ECONNREFUSED) in `cause`. */
function causeCode(error: Error): string | undefined {
  const cause = error.cause as { code?: unknown } | undefined;
  return typeof cause?.code === 'string' ? cause.code : undefined;
}

/** `fetch`, with a failure to reach the server turned into an `API_UNAVAILABLE` ApiError. */
export async function fetchApi(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    // An abort is the caller's choice, not an outage.
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw apiUnavailable(new URL(url, 'http://localhost').origin, error);
  }
}
