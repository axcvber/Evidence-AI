'use client';

import type { FeedbackReason, MessageFeedback } from '@evidence/shared';
import { MAX_FEEDBACK_COMMENT_LENGTH } from '@evidence/shared';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { type FeedbackInput, useRateAnswer } from './queries';

const reasons: { value: FeedbackReason; label: string }[] = [
  { value: 'wrong', label: 'Wrong' },
  { value: 'incomplete', label: 'Incomplete' },
  { value: 'bad_source', label: 'Bad source' },
  { value: 'other', label: 'Other' },
];

/** Thumbs up or down on an answer; a thumbs-down asks why. Clicking the chosen thumb undoes it. */
export function FeedbackButtons({
  messageId,
  initial,
}: {
  messageId: string;
  initial: MessageFeedback | null;
}) {
  const [feedback, setFeedback] = useState<MessageFeedback | null>(initial);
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
      {feedback && (
        <span className="text-xs text-muted-foreground" role="status">
          Thanks for the feedback
        </span>
      )}
    </div>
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
