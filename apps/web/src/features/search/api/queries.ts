'use client';

import type { SearchCandidate } from '@evidence/shared';
import { searchEndpoints } from '@evidence/shared';
import { useQuery } from '@tanstack/react-query';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { isApiError } from '@/lib/api/api-error';
import { browserApi } from '@/lib/api/browser-api';
import { searchKeys } from './keys';

/** Passages shown per search. */
export const SEARCH_LIMIT = 30;

export const searchFileTypes = ['pdf', 'docx', 'md', 'txt'] as const;
export type SearchFileType = (typeof searchFileTypes)[number];

export const searchDates = { '7d': 7, '30d': 30, '365d': 365 } as const;
export type SearchDate = keyof typeof searchDates;

/** What the page's URL holds: the question and its filters. */
export interface SearchParams {
  q: string;
  collection?: string | undefined;
  type?: SearchFileType | undefined;
  date?: SearchDate | undefined;
}

/** The start of the UTC day `days` ago, so the query key stays the same all day. */
function since(days: number): string {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - days);
  return start.toISOString();
}

/**
 * Hybrid search over the passages the user can read. A query, not a mutation: the same
 * question and filters are answered from the cache for 5 minutes, so going back doesn't
 * embed (and pay for) the question again.
 */
export function useSearch(params: SearchParams) {
  const workspaceId = useWorkspace().workspace.id;
  const body = {
    query: params.q.trim(),
    limit: SEARCH_LIMIT,
    collectionIds: params.collection ? [params.collection] : undefined,
    fileTypes: params.type ? [params.type] : undefined,
    updatedAfter: params.date ? since(searchDates[params.date]) : undefined,
  };
  return useQuery({
    queryKey: searchKeys(workspaceId).search(body),
    queryFn: async (): Promise<SearchCandidate[]> =>
      (await browserApi(searchEndpoints.search, { body })).results,
    enabled: body.query.length > 0,
    staleTime: 5 * 60_000,
    // A refusal (not configured, cost limit, invalid) won't change on retry.
    retry: (failures, error) => !(isApiError(error) && error.status < 500) && failures < 2,
  });
}
