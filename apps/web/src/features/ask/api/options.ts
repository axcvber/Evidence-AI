import { conversationEndpoints } from '@evidence/shared';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import type { ApiCaller } from '@/lib/api/api-caller';
import { conversationKeys } from './keys';

const PAGE_SIZE = 25;

/**
 * Your conversations, most recently active first; `q` searches titles and messages. Shared by
 * the History page's server prefetch (`serverApi`) and `useConversations` (`browserApi`).
 */
export function conversationListOptions(workspaceId: string, q: string, api: ApiCaller) {
  return infiniteQueryOptions({
    queryKey: conversationKeys(workspaceId).list(q),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(conversationEndpoints.list, {
        query: { limit: PAGE_SIZE, cursor: pageParam, q: q || undefined },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

/**
 * One conversation with its messages. Shared by the Ask page's server prefetch (`?c=`) and
 * `useConversation`, which adds how the chat keeps it in the browser.
 */
export function conversationDetailOptions(
  workspaceId: string,
  conversationId: string,
  api: ApiCaller,
) {
  return queryOptions({
    queryKey: conversationKeys(workspaceId).detail(conversationId),
    queryFn: () => api(conversationEndpoints.get, { params: { conversationId } }),
    // The chat owns the messages once open: what the server sent is never refetched.
    staleTime: Infinity,
  });
}
