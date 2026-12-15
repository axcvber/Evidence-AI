import type { EvalCaseType } from '@evidence/shared';
import { evalEndpoints } from '@evidence/shared';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import type { ApiCaller } from '@/lib/api/api-caller';
import { isActive } from '../lib/runs';
import { evalKeys } from './keys';

// Query options shared by the eval pages' server prefetch (serverApi) and their hooks
// (browserApi), so both use the same keys and the server's data hydrates the page.

/** How often runs refresh while one is queued or running. */
const POLL_MS = 3_000;
const PAGE_SIZE = 100;

export function evalSetListOptions(workspaceId: string, api: ApiCaller) {
  return queryOptions({
    queryKey: evalKeys(workspaceId).sets,
    queryFn: () => api(evalEndpoints.listSets, { query: { limit: 100 } }),
  });
}

/** A set's cases, a page at a time; `type` narrows them to one case type. */
export function evalCaseListOptions(
  workspaceId: string,
  evalSetId: string,
  type: EvalCaseType | undefined,
  api: ApiCaller,
) {
  return infiniteQueryOptions({
    queryKey: [...evalKeys(workspaceId).sets, evalSetId, 'cases', type ?? 'all'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(evalEndpoints.listCases, {
        params: { evalSetId },
        query: { limit: PAGE_SIZE, cursor: pageParam, type },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

/** Runs, newest first (one page of 100); refreshes while any is queued or running. */
export function evalRunListOptions(
  workspaceId: string,
  evalSetId: string | undefined,
  api: ApiCaller,
) {
  return queryOptions({
    queryKey: [...evalKeys(workspaceId).runs, 'list', evalSetId ?? 'all'],
    queryFn: () => api(evalEndpoints.listRuns, { query: { limit: 100, evalSetId } }),
    refetchInterval: (query) => (query.state.data?.items.some(isActive) ? POLL_MS : false),
  });
}

/** One run with its metrics; refreshes while it is queued or running. */
export function evalRunOptions(workspaceId: string, evalRunId: string, api: ApiCaller) {
  return queryOptions({
    queryKey: [...evalKeys(workspaceId).runs, 'detail', evalRunId],
    queryFn: () => api(evalEndpoints.getRun, { params: { evalRunId } }),
    refetchInterval: (query) => (query.state.data && isActive(query.state.data) ? POLL_MS : false),
  });
}

/** A run's results, pages of 100; refreshes with the run while it is active. */
export function evalResultListOptions(
  workspaceId: string,
  evalRunId: string,
  active: boolean,
  api: ApiCaller,
) {
  return infiniteQueryOptions({
    queryKey: [...evalKeys(workspaceId).runs, 'results', evalRunId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(evalEndpoints.listResults, {
        params: { evalRunId },
        query: { limit: PAGE_SIZE, cursor: pageParam },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchInterval: active ? POLL_MS : false,
  });
}

/** Two runs of one set, case by case. */
export function evalComparisonOptions(
  workspaceId: string,
  base: string,
  target: string,
  api: ApiCaller,
) {
  return queryOptions({
    queryKey: [...evalKeys(workspaceId).runs, 'compare', base, target],
    queryFn: () => api(evalEndpoints.compareRuns, { query: { base, target } }),
  });
}
