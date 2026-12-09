'use client';

import type { FeedbackRating, FeedbackReason } from '@evidence/shared';
import { conversationEndpoints } from '@evidence/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { browserApi } from '@/lib/api/browser-api';

const PAGE_SIZE = 25;

// Keys start with the workspace ID so another workspace's cached data never shows up.
export function useConversationKeys() {
  const id = useWorkspace().workspace.id;
  return {
    all: ['workspace', id, 'conversations'] as const,
    list: (q: string) => ['workspace', id, 'conversations', 'list', q] as const,
    detail: (conversationId: string) =>
      ['workspace', id, 'conversations', 'detail', conversationId] as const,
  };
}

/** Your conversations, most recently active first; `q` searches titles and messages. */
export function useConversations(q: string) {
  const keys = useConversationKeys();
  return useInfiniteQuery({
    queryKey: keys.list(q),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      browserApi(conversationEndpoints.list, {
        query: { limit: PAGE_SIZE, cursor: pageParam, q: q || undefined },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

/**
 * One conversation with its messages, fetched fresh each time the page opens it (the chat
 * owns it afterwards: no background refetches, and nothing kept once the page closes).
 */
export function useConversation(conversationId: string | null) {
  const keys = useConversationKeys();
  return useQuery({
    queryKey: keys.detail(conversationId ?? 'none'),
    queryFn: () =>
      browserApi(conversationEndpoints.get, { params: { conversationId: conversationId ?? '' } }),
    enabled: conversationId !== null,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

export function useDeleteConversation() {
  const queryClient = useQueryClient();
  const keys = useConversationKeys();
  return useMutation({
    mutationFn: (conversationId: string) =>
      browserApi(conversationEndpoints.delete, { params: { conversationId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all }),
  });
}

export type FeedbackInput = {
  rating: FeedbackRating;
  reason?: FeedbackReason | undefined;
  comment?: string | undefined;
} | null;

/** Saves (or with null removes) your rating of an answer. */
export function useRateAnswer(messageId: string) {
  const queryClient = useQueryClient();
  const keys = useConversationKeys();
  return useMutation({
    mutationFn: (input: FeedbackInput) =>
      input
        ? browserApi(conversationEndpoints.putFeedback, { params: { messageId }, body: input })
        : browserApi(conversationEndpoints.deleteFeedback, { params: { messageId } }).then(
            () => null,
          ),
    // Saved conversations show the rating when reopened.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all, refetchType: 'none' }),
  });
}

/** Shares a downvoted answer with the workspace's admins, to add to an eval set. */
export function useShareForEvals(messageId: string) {
  const queryClient = useQueryClient();
  const keys = useConversationKeys();
  return useMutation({
    mutationFn: () => browserApi(conversationEndpoints.shareForEvals, { params: { messageId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all, refetchType: 'none' }),
  });
}
