'use client';

import { MAX_CHAT_MESSAGE_LENGTH } from '@evidence/shared';
import { ArrowUp, Square } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { PromptBar, PromptBarButton, PromptBarTextarea } from '@/components/prompt-bar';
import { cn } from '@/lib/utils';

/** The question box: Enter sends, Shift+Enter adds a line; Stop while an answer streams. */
export function Composer({
  busy,
  onSend,
  onStop,
  centered = false,
}: {
  busy: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  /** A new chat's box in the middle of the page, rather than at the bottom of a chat. */
  centered?: boolean;
}) {
  const [text, setText] = useState('');
  const trimmed = text.trim();
  const tooLong = text.length > MAX_CHAT_MESSAGE_LENGTH;

  function send() {
    if (!trimmed || tooLong || busy) return;
    onSend(trimmed);
    setText('');
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  }

  return (
    <form
      className={cn('space-y-2', !centered && 'sticky bottom-0 bg-background pt-2 pb-4')}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <PromptBar
        action={
          busy ? (
            <PromptBarButton type="button" variant="outline" aria-label="Stop" onClick={onStop}>
              <Square className="fill-current" />
            </PromptBarButton>
          ) : (
            <PromptBarButton type="submit" aria-label="Send" disabled={!trimmed || tooLong}>
              <ArrowUp />
            </PromptBarButton>
          )
        }
      >
        <PromptBarTextarea
          aria-label="Your question"
          placeholder="Ask a question about your documents…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          autoFocus={centered}
        />
      </PromptBar>
      <p
        className={cn(
          'px-4 text-xs',
          tooLong ? 'text-destructive' : 'text-muted-foreground',
          centered && 'text-center',
        )}
      >
        {tooLong
          ? `Questions can be up to ${String(MAX_CHAT_MESSAGE_LENGTH)} characters (${String(text.length)} now).`
          : "Questions the documents can't answer are shown to workspace admins, without your name."}
      </p>
    </form>
  );
}
