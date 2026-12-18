import { groupEndpoints } from '@evidence/shared';
import { infiniteQueryOptions } from '@tanstack/react-query';
import type { ApiCaller } from '@/lib/api/api-caller';
import { groupKeys } from './keys';

export const PAGE_SIZE = 25;

/** The workspace's groups, 25 a page. Shared by the Groups page's server prefetch and `useGroups`. */
export function groupListOptions(workspaceId: string, api: ApiCaller) {
  return infiniteQueryOptions({
    queryKey: groupKeys(workspaceId).all,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(groupEndpoints.list, { query: { limit: PAGE_SIZE, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}
