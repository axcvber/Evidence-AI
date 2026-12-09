'use client';

import type { ChatSource, ChatStage } from '@evidence/shared';
import { MAX_CHAT_MESSAGE_LENGTH, NOT_FOUND_ANSWER, ROUTES, withQuery } from '@evidence/shared';
import { ArrowUp, Info, Loader2, Plus, Square } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useState, type KeyboardEvent } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { isApiError } from '@/lib/api/api-error';
import { AnswerText } from './answer-text';
import {
  type AnswerSource,
  type AskUIMessage,
  citationsOf,
  sourcesOf,
  textOf,
  toUIMessages,
} from './chat-message';
import { FeedbackButtons } from './feedback-buttons';
import { useConversation } from './queries';
import { SourcePanel } from './source-panel';
import { SourcesList } from './sources-list';
import { useStickToBottom } from './use-stick-to-bottom';
import { UsageBanner } from '@/features/usage/usage-notice';
import { useAskChat } from './use-ask-chat';

const stageLabels: Record<ChatStage, string> = {
  rewriting: 'Reading the conversation…',
  searching: 'Searching your documents…',
  answering: 'Writing the answer…',
  verifying: 'Checking citations…',
};

const MARKERS = /\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g;

function citedNumbers(text: string): Set<number> {
  const numbers = new Set<number>();
  for (const match of text.matchAll(MARKERS)) {
    for (const part of (match[1] ?? '').split(',')) numbers.add(Number(part.trim()));
  }
  return numbers;
}

interface Session {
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
 * Ask: a chat over the documents the user can read. `?c=<id>` opens a saved conversation; a
 * new one gets its id in the URL once the server has created it, without remounting the chat.
 */
export function AskPage() {
  const router = useRouter();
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

  const onConversation = useCallback(
    (conversationId: string) => {
      setSession((s) => ({ ...s, conversationId }));
      window.history.replaceState(null, '', withQuery(askPath, { c: conversationId }));
    },
    [askPath],
  );

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <PageHeader
        title="Ask"
        description="Answers from the documents you can access, with a source for every claim."
        actions={
          session.conversationId && (
            <Button variant="outline" size="sm" onClick={() => router.push(askPath)}>
              <Plus />
              New chat
            </Button>
          )
        }
      />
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

function SavedConversation({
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

function ChatView({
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

  return (
    <>
      {chat.messages.length === 0 && !busy && (
        <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
          Ask about anything in your documents, like a policy, a process or a number. Every claim in
          the answer links to the passage it comes from, and claims a source doesn&apos;t back are
          flagged.
        </p>
      )}
      <div ref={content} className="space-y-6" aria-live="polite">
        {chat.messages.map((message, i) =>
          message.role === 'user' ? (
            <UserMessage key={message.id} text={textOf(message)} />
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
      <Composer
        busy={busy}
        onSend={(text) => {
          chat.clearError();
          void chat.sendMessage({ text });
          pin();
        }}
        onStop={() => void chat.stop()}
      />
      <SourcePanel source={openSource} onClose={() => setOpenSource(null)} />
    </>
  );
}

function UserMessage({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] rounded-2xl bg-muted px-4 py-2 whitespace-pre-wrap">{text}</p>
    </div>
  );
}

function StageIndicator({ stage }: { stage: ChatStage }) {
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
      <Loader2 className="size-4 animate-spin" />
      {stageLabels[stage]}
    </p>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Info className="size-3.5" />
      {children}
    </p>
  );
}

function AssistantMessage({
  message,
  question,
  streaming,
  errored,
  stage,
  onOpenSource,
}: {
  message: AskUIMessage;
  question: string;
  streaming: boolean;
  /** The stream ended with an error (shown below the chat). */
  errored: boolean;
  stage: ChatStage | null;
  onOpenSource: (n: number) => void;
}) {
  const { workspace } = useWorkspace();
  const text = textOf(message);
  const citations = citationsOf(message);
  const sources: AnswerSource[] = sourcesOf(message);
  const metadata = message.metadata;
  const status = metadata?.status;
  const notFound = status === 'not_found' || (!streaming && text.trim() === NOT_FOUND_ANSWER);

  if (notFound) {
    return (
      <div className="space-y-2" data-testid="answer">
        <p className="text-muted-foreground">{NOT_FOUND_ANSWER}</p>
        <p className="text-sm">
          <Link
            className="underline underline-offset-4"
            href={withQuery(ROUTES.WORKSPACE(workspace.slug).SEARCH, { q: question })}
          >
            Search for related passages
          </Link>{' '}
          <span className="text-muted-foreground">
            or ask an admin whether the document is shared with you.
          </span>
        </p>
        {metadata?.messageId && (
          <FeedbackButtons
            messageId={metadata.messageId}
            initial={metadata.feedback ?? null}
            shared={metadata.sharedForEvals ?? false}
          />
        )}
      </div>
    );
  }

  // No final status after the stream ended without an error: the user stopped it.
  const stopped = status === 'stopped' || (!streaming && !status && !errored);
  return (
    <div className="space-y-3" data-testid="answer">
      {text && (
        <AnswerText
          text={text}
          citations={citations}
          streaming={streaming}
          onOpenSource={onOpenSource}
        />
      )}
      {stage && <StageIndicator stage={stage} />}
      {status === 'failed' && <Note>The answer couldn&apos;t be completed.</Note>}
      {stopped && (
        <Note>{text ? "Stopped. Citations aren't checked for a partial answer." : 'Stopped.'}</Note>
      )}
      {metadata?.citationCheck === 'failed' && (
        <Note>Citations couldn&apos;t be checked for this answer.</Note>
      )}
      {metadata?.fellBack && (
        <Note>Answered by a backup model: the chosen one was unavailable.</Note>
      )}
      {!streaming && (
        <SourcesList sources={sources} cited={citedNumbers(text)} onOpen={onOpenSource} />
      )}
      {!streaming && status === 'answered' && metadata?.messageId && (
        <FeedbackButtons
          messageId={metadata.messageId}
          initial={metadata.feedback ?? null}
          shared={metadata.sharedForEvals ?? false}
        />
      )}
    </div>
  );
}

function Composer({
  busy,
  onSend,
  onStop,
}: {
  busy: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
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
      className="sticky bottom-0 space-y-1 bg-background pt-2 pb-4"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <div className="relative">
        <Textarea
          aria-label="Your question"
          placeholder="Ask a question about your documents…"
          className="max-h-48 min-h-14 resize-none pr-12"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="absolute right-2 bottom-2">
          {busy ? (
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              aria-label="Stop"
              onClick={onStop}
            >
              <Square className="fill-current" />
            </Button>
          ) : (
            <Button type="submit" size="icon-sm" aria-label="Send" disabled={!trimmed || tooLong}>
              <ArrowUp />
            </Button>
          )}
        </div>
      </div>
      <p className={tooLong ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
        {tooLong
          ? `Questions can be up to ${String(MAX_CHAT_MESSAGE_LENGTH)} characters (${String(text.length)} now).`
          : 'Enter to send, Shift+Enter for a new line.'}
      </p>
      <p className="text-xs text-muted-foreground">
        Questions the documents can&apos;t answer are shown to workspace admins, without your name.
      </p>
    </form>
  );
}
