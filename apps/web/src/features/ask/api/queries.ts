'use client';

import type { FeedbackRating, FeedbackReason } from '@evidence/shared';
import { conversationEndpoints } from '@evidence/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { browserApi } from '@/lib/api/browser-api';
import { conversationKeys } from './keys';
import { conversationDetailOptions, conversationListOptions } from './options';

export function useConversationKeys() {
  return conversationKeys(useWorkspace().workspace.id);
}

/** Your conversations, most recently active first; `q` searches titles and messages. */
export function useConversations(q: string) {
  return useInfiniteQuery(conversationListOptions(useWorkspace().workspace.id, q, browserApi));
}

/**
 * One conversation with its messages, fetched fresh each time the page opens it (from the
 * server's prefetch, or here). The chat owns it afterwards: no background refetches, and
 * nothing kept once the page closes.
 */
export function useConversation(conversationId: string | null) {
  const workspaceId = useWorkspace().workspace.id;
  return useQuery({
    ...conversationDetailOptions(workspaceId, conversationId ?? 'none', browserApi),
    enabled: conversationId !== null,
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
