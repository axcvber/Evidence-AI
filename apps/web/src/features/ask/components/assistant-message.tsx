'use client';

import type { ChatStage } from '@evidence/shared';
import { NOT_FOUND_ANSWER, ROUTES, withQuery } from '@evidence/shared';
import { Info } from 'lucide-react';
import Link from 'next/link';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import {
  type AnswerSource,
  type AskUIMessage,
  citationsOf,
  sourcesOf,
  textOf,
} from '../lib/chat-message';
import { citedNumbers } from '../lib/cited-numbers';
import { AnswerText } from './answer-text';
import { FeedbackButtons } from './feedback-buttons';
import { ASSISTANT_NAME, MessageHeader } from './message-header';
import { SourcesList } from './sources-list';
import { StageIndicator } from './stage-indicator';

/** An answer: its text with citation chips, notes about how it ended, sources and feedback. */
export function AssistantMessage({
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
        <MessageHeader message={message} author={ASSISTANT_NAME} />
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
      <MessageHeader message={message} author={ASSISTANT_NAME} />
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

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Info className="size-3.5" />
      {children}
    </p>
  );
}
