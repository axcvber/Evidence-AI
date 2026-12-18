'use client';

import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { useAskSession } from '../hooks/use-ask-session';
import { ChatView } from './chat-view';
import { SavedConversation } from './saved-conversation';

/**
 * Ask: a chat over the documents the user can read. `?c=<id>` opens a saved conversation; a
 * new one gets its id in the URL once the server has created it, without remounting the chat.
 */
export function AskPage() {
  const router = useRouter();
  const { session, onConversation, askPath } = useAskSession();

  return (
    // The viewport less the header (3rem) and the layout's top padding (1.5rem; the layout
    // drops its bottom padding for this page), so an open conversation keeps its question box
    // at the bottom even when it is short.
    <div
      data-chat-page
      className="mx-auto flex min-h-[calc(100svh-4.5rem)] w-full max-w-3xl flex-col gap-6"
    >
      {session.conversationId && (
        <PageHeader
          title="Ask"
          actions={
            <Button variant="outline" size="sm" onClick={() => router.push(askPath)}>
              <Plus />
              New chat
            </Button>
          }
        />
      )}
      {session.fromUrl && session.conversationId ? (
        <SavedConversation
          key={session.key}
          conversationId={session.conversationId}
          onConversation={onConversation}
        />
      ) : (
        <ChatView
          key={session.key}
          conversationId={null}
          initialMessages={[]}
          onConversation={onConversation}
        />
      )}
    </div>
  );
}
