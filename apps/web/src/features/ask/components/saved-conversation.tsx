'use client';

import { ApiErrorAlert } from '@/components/api-error-alert';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiError } from '@/lib/api/api-error';
import { useConversation } from '../api/queries';
import { toUIMessages } from '../lib/chat-message';
import { isConversationId } from '../lib/conversation-id';
import { ChatView } from './chat-view';

/** A conversation opened from the URL: its saved messages, then the chat continues from them. */
export function SavedConversation({
  conversationId,
  onConversation,
}: {
  conversationId: string;
  onConversation: (id: string) => void;
}) {
  const valid = isConversationId(conversationId);
  const conversation = useConversation(valid ? conversationId : null);
  if (!valid) return <ConversationMissing />;
  if (conversation.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="ml-auto h-10 w-2/3" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (conversation.error) {
    return isApiError(conversation.error, 'CONVERSATION_NOT_FOUND') ? (
      <ConversationMissing />
    ) : (
      <ApiErrorAlert error={conversation.error} capability="ask" />
    );
  }
  return (
    <ChatView
      conversationId={conversationId}
      initialMessages={toUIMessages(conversation.data)}
      onConversation={onConversation}
    />
  );
}

/** No conversation to show: deleted, someone else's, or not an id. */
function ConversationMissing() {
  return (
    <p className="text-muted-foreground">This conversation doesn&apos;t exist or was deleted.</p>
  );
}
