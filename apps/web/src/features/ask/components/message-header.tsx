'use client';

import { useState } from 'react';
import { LocalTime } from '@/components/local-time';
import { cn } from '@/lib/utils';
import type { AskUIMessage } from '../lib/chat-message';

/** How answers are signed in the chat. */
export const ASSISTANT_NAME = 'Evidence AI';

/**
 * Who wrote the message and when, above it: the time first for your questions (right-aligned),
 * after the name for answers. Saved messages carry their time; one of this visit shows when it
 * appeared.
 */
export function MessageHeader({ message, author }: { message: AskUIMessage; author: string }) {
  const [seenAt] = useState(() => new Date().toISOString());
  const mine = message.role === 'user';
  return (
    <p className={cn('flex h-4 items-center gap-2 text-xs', mine && 'flex-row-reverse')}>
      <span className="font-medium">{author}</span>
      <LocalTime iso={message.metadata?.createdAt ?? seenAt} className="text-muted-foreground" />
    </p>
  );
}
