'use client';

import { ROUTES } from '@evidence/shared';
import Link from 'next/link';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { isApiError } from '@/lib/api/api-error';
import { useConversation } from '../api/queries';
import { toUIMessages } from '../lib/chat-message';
import { ChatView } from './chat-view';

/** A conversation opened from the URL: its saved messages, then the chat continues from them. */
export function SavedConversation({
  conversationId,
  onConversation,
}: {
  conversationId: string;
  onConversation: (id: string) => void;
}) {
  const { workspace } = useWorkspace();
  const conversation = useConversation(conversationId);
  if (conversation.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="ml-auto h-10 w-2/3" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (conversation.error) {
    return (
      <div className="space-y-3">
        {isApiError(conversation.error, 'CONVERSATION_NOT_FOUND') ? (
          <p className="text-muted-foreground">
            This conversation doesn&apos;t exist or was deleted.
          </p>
        ) : (
          <ApiErrorAlert error={conversation.error} capability="ask" />
        )}
        <Button asChild variant="outline" size="sm">
          <Link href={ROUTES.WORKSPACE(workspace.slug).ASK}>Start a new chat</Link>
        </Button>
      </div>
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
