'use client';

import { ROUTES, withQuery } from '@evidence/shared';
import { useSearchParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { useWorkspace } from '@/features/workspace/context/workspace-context';

export interface Session {
  /** Remounts the chat when it changes: a new chat, or another conversation opened. */
  key: string;
  conversationId: string | null;
  /** Opened from the URL (load its messages), rather than started on this page. */
  fromUrl: boolean;
  /** The URL shows `conversationId` (a new chat's id reaches it a moment after it starts). */
  inUrl: boolean;
}

function newSession(c: string | null): Session {
  return {
    key: c ?? crypto.randomUUID(),
    conversationId: c,
    fromUrl: c !== null,
    inUrl: c !== null,
  };
}

/**
 * Which chat the Ask page shows, kept in step with `?c=`: opening another conversation or a
 * new chat starts a new session; a new chat's own id reaching the URL does not.
 */
export function useAskSession() {
  const { workspace } = useWorkspace();
  const askPath = ROUTES.WORKSPACE(workspace.slug).ASK;
  const c = useSearchParams().get('c');
  const [session, setSession] = useState<Session>(() => newSession(c));
  if (c !== null && c === session.conversationId && !session.inUrl) {
    // The id of the conversation this chat created has reached the URL.
    setSession({ ...session, inUrl: true });
  } else if (c !== session.conversationId && (c !== null || session.inUrl)) {
    // Another conversation was opened, or a new chat. A null `c` while the session's new
    // conversation isn't in the URL yet only means the URL hasn't caught up: keep the chat.
    setSession(newSession(c));
  }

  /** A new chat's conversation was created: put its id in the URL without remounting. */
  const onConversation = useCallback(
    (conversationId: string) => {
      setSession((s) => ({ ...s, conversationId }));
      window.history.replaceState(null, '', withQuery(askPath, { c: conversationId }));
    },
    [askPath],
  );

  return { session, onConversation, askPath };
}
