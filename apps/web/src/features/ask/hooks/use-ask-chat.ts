'use client';

import { useChat } from '@ai-sdk/react';
import type { ChatStage } from '@evidence/shared';
import { chatDataPartSchemas, chatEndpoints, chatMessageMetadataSchema } from '@evidence/shared';
import { useQueryClient } from '@tanstack/react-query';
import { DefaultChatTransport } from 'ai';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '@/lib/api/api-error';
import { type AskUIMessage, textOf } from '../lib/chat-message';
import { usageKeys } from '@/features/usage/api/keys';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { useConversationKeys } from '../api/queries';

/** Refusals before the stream starts (400, 402, 404, 503) are JSON: make them ApiErrors. */
const apiFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  if (!response.ok) throw await ApiError.fromResponse(response);
  return response;
};

/**
 * useChat over POST /chat. The server keeps the history, so each request sends only the new
 * question and the conversation it belongs to; `onConversation` hears the id of a new one
 * (from the stream's start metadata) so the page can put it in the URL.
 */
export function useAskChat(input: {
  conversationId: string | null;
  initialMessages: AskUIMessage[];
  onConversation: (conversationId: string) => void;
}) {
  const conversationId = useRef(input.conversationId);
  const { onConversation } = input;
  const [stage, setStage] = useState<ChatStage | null>(null);
  const queryClient = useQueryClient();
  const keys = useConversationKeys();
  const usageKey = usageKeys(useWorkspace().workspace.id).all;

  const transport = useMemo(
    () =>
      new DefaultChatTransport<AskUIMessage>({
        api: `/api${chatEndpoints.send.path}`,
        credentials: 'same-origin',
        fetch: apiFetch,
        prepareSendMessagesRequest: ({ messages }) => {
          const last = messages.at(-1);
          return {
            body: {
              conversationId: conversationId.current ?? undefined,
              message: last ? textOf(last) : '',
            },
          };
        },
      }),
    [],
  );

  const chat = useChat<AskUIMessage>({
    id: input.conversationId ?? undefined,
    messages: input.initialMessages,
    transport,
    messageMetadataSchema: chatMessageMetadataSchema,
    dataPartSchemas: chatDataPartSchemas,
    experimental_throttle: 50,
    onData: (part) => {
      if (part.type === 'data-status') setStage(part.data.stage);
    },
    onFinish: () => {
      setStage(null);
      void queryClient.invalidateQueries({ queryKey: keys.all });
      // The answer spent: the usage warning may have changed.
      void queryClient.invalidateQueries({ queryKey: usageKey });
    },
    onError: () => {
      setStage(null);
      void queryClient.invalidateQueries({ queryKey: usageKey });
    },
  });

  // The start metadata carries the conversation id of a new chat.
  const started = chat.messages.findLast((m) => m.role === 'assistant')?.metadata?.conversationId;
  useEffect(() => {
    if (started && conversationId.current !== started) {
      conversationId.current = started;
      onConversation(started);
    }
  }, [started, onConversation]);

  return { ...chat, stage };
}
