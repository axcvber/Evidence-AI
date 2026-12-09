'use client';

import type { FeedbackReason, MessageFeedback } from '@evidence/shared';
import { MAX_FEEDBACK_COMMENT_LENGTH } from '@evidence/shared';
import { Share2, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api/api-error';
import { cn } from '@/lib/utils';
import { type FeedbackInput, useRateAnswer, useShareForEvals } from './queries';

const reasons: { value: FeedbackReason; label: string }[] = [
  { value: 'wrong', label: 'Wrong' },
  { value: 'incomplete', label: 'Incomplete' },
  { value: 'bad_source', label: 'Bad source' },
  { value: 'other', label: 'Other' },
];

/**
 * Thumbs up or down on an answer; a thumbs-down asks why, and can then be shared with the
 * workspace's admins to become an eval case. Clicking the chosen thumb undoes it (a share
 * stays: it's a copy).
 */
export function FeedbackButtons({
  messageId,
  initial,
  shared: initiallyShared,
}: {
  messageId: string;
  initial: MessageFeedback | null;
  shared: boolean;
}) {
  const [feedback, setFeedback] = useState<MessageFeedback | null>(initial);
  const [shared, setShared] = useState(initiallyShared);
  const [open, setOpen] = useState(false);
  const rate = useRateAnswer(messageId);

  function save(input: FeedbackInput) {
    const previous = feedback;
    setFeedback(
      input
        ? { rating: input.rating, reason: input.reason ?? null, comment: input.comment ?? null }
        : null,
    );
    rate.mutate(input, {
      onError: () => {
        setFeedback(previous);
        toast.error("Your feedback wasn't saved. Please try again.");
      },
    });
  }

  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Good answer"
        aria-pressed={feedback?.rating === 'up'}
        className={cn(feedback?.rating === 'up' && 'text-emerald-700 dark:text-emerald-400')}
        onClick={() => save(feedback?.rating === 'up' ? null : { rating: 'up' })}
      >
        <ThumbsUp className={cn(feedback?.rating === 'up' && 'fill-current')} />
      </Button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Bad answer"
            aria-pressed={feedback?.rating === 'down'}
            className={cn(feedback?.rating === 'down' && 'text-red-700 dark:text-red-400')}
            onClick={(event) => {
              if (feedback?.rating === 'down') {
                event.preventDefault();
                save(null);
              }
            }}
          >
            <ThumbsDown className={cn(feedback?.rating === 'down' && 'fill-current')} />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80">
          <DownvoteForm
            onSubmit={(input) => {
              setOpen(false);
              save(input);
            }}
          />
        </PopoverContent>
      </Popover>
      {(feedback !== null || shared) && (
        <span className="text-xs text-muted-foreground" role="status">
          {shared ? 'Shared with admins' : 'Thanks for the feedback'}
        </span>
      )}
      {feedback?.rating === 'down' && !shared && (
        <ShareForEvals messageId={messageId} onShared={() => setShared(true)} />
      )}
    </div>
  );
}

/** Asks before sharing: conversations are private, so this is the author's choice. */
function ShareForEvals({ messageId, onShared }: { messageId: string; onShared: () => void }) {
  const [open, setOpen] = useState(false);
  const share = useShareForEvals(messageId);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 text-xs">
          <Share2 /> Share with admins
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-3 text-sm">
        <p>
          Admins use shared answers to test and improve answers. They&apos;ll see this question, the
          earlier messages in this chat, the answer and your feedback, but only the parts from
          documents they can read.
        </p>
        <p className="text-muted-foreground">
          It stays shared even if you delete this conversation.
        </p>
        <Button
          size="sm"
          disabled={share.isPending}
          onClick={() =>
            share.mutate(undefined, {
              onSuccess: () => {
                setOpen(false);
                onShared();
              },
              onError: (error) => {
                // Shared from another tab already: it is shared.
                if (error instanceof ApiError && error.code === 'ALREADY_SHARED') {
                  setOpen(false);
                  onShared();
                } else {
                  toast.error("The answer wasn't shared. Please try again.");
                }
              },
            })
          }
        >
          Share
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function DownvoteForm({ onSubmit }: { onSubmit: (input: FeedbackInput) => void }) {
  const [reason, setReason] = useState<FeedbackReason | null>(null);
  const [comment, setComment] = useState('');
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({
          rating: 'down',
          reason: reason ?? undefined,
          comment: comment.trim() || undefined,
        });
      }}
    >
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">What was wrong with it?</legend>
        <div className="flex flex-wrap gap-1.5" role="radiogroup">
          {reasons.map((r) => (
            <Button
              key={r.value}
              type="button"
              role="radio"
              aria-checked={reason === r.value}
              variant={reason === r.value ? 'default' : 'outline'}
              size="sm"
              onClick={() => setReason(reason === r.value ? null : r.value)}
            >
              {r.label}
            </Button>
          ))}
        </div>
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor="feedback-comment">Comment (optional)</Label>
        <Textarea
          id="feedback-comment"
          rows={3}
          maxLength={MAX_FEEDBACK_COMMENT_LENGTH}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
      </div>
      <Button type="submit" size="sm">
        Send feedback
      </Button>
    </form>
  );
}
