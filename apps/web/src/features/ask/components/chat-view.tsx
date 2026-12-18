'use client';

import type { ChatSource } from '@evidence/shared';
import { useState } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { UsageBanner } from '@/features/usage/components/usage-notice';
import { useAskChat } from '../hooks/use-ask-chat';
import { useStickToBottom } from '../hooks/use-stick-to-bottom';
import { type AskUIMessage, sourcesOf, textOf } from '../lib/chat-message';
import { AssistantMessage } from './assistant-message';
import { Composer } from './composer';
import { SourcePanel } from './source-panel';
import { StageIndicator } from './stage-indicator';
import { UserMessage } from './user-message';

/**
 * One chat: the centred question box of a new chat, or the messages with the box at the
 * bottom. Streams answers through useAskChat and opens cited sources in the side panel.
 */
export function ChatView({
  conversationId,
  initialMessages,
  onConversation,
}: {
  conversationId: string | null;
  initialMessages: AskUIMessage[];
  onConversation: (id: string) => void;
}) {
  const chat = useAskChat({ conversationId, initialMessages, onConversation });
  const [openSource, setOpenSource] = useState<ChatSource | null>(null);
  const busy = chat.status === 'submitted' || chat.status === 'streaming';
  const last = chat.messages.at(-1);
  // Follows the answer as it streams, unless the reader scrolls up.
  const { content, pin } = useStickToBottom<HTMLDivElement>();

  const openFrom = (message: AskUIMessage) => (n: number) => {
    const source = sourcesOf(message).find((s) => s.n === n);
    if (source && source.available !== false) setOpenSource(source);
  };

  const send = (text: string) => {
    chat.clearError();
    void chat.sendMessage({ text });
    pin();
  };

  // A new chat: the question box in the middle of the page, nothing else.
  if (chat.messages.length === 0 && !busy) {
    return (
      <div className="flex min-h-[60svh] flex-col justify-center gap-6">
        <div className="space-y-2 text-center">
          <h1 className="text-3xl font-semibold tracking-tight">Ask your documents</h1>
          <p className="text-muted-foreground">
            Answers from the documents you can access, with a source for every claim.
          </p>
        </div>
        {chat.error && <ApiErrorAlert error={chat.error} capability="ask" />}
        <UsageBanner />
        <Composer busy={false} onSend={send} onStop={() => void chat.stop()} centered />
      </div>
    );
  }

  return (
    <>
      <div ref={content} className="flex-1 space-y-6" aria-live="polite">
        {chat.messages.map((message, i) =>
          message.role === 'user' ? (
            <UserMessage key={message.id} message={message} />
          ) : (
            <AssistantMessage
              key={message.id}
              message={message}
              question={(() => {
                const previous = chat.messages[i - 1];
                return previous ? textOf(previous) : '';
              })()}
              streaming={busy && message === last}
              errored={Boolean(chat.error) && message === last}
              stage={busy && message === last ? chat.stage : null}
              onOpenSource={openFrom(message)}
            />
          ),
        )}
        {busy && last?.role === 'user' && <StageIndicator stage={chat.stage ?? 'searching'} />}
        {chat.error && <ApiErrorAlert error={chat.error} capability="ask" />}
      </div>
      <UsageBanner />
      <Composer busy={busy} onSend={send} onStop={() => void chat.stop()} />
      <SourcePanel source={openSource} onClose={() => setOpenSource(null)} />
    </>
  );
}
