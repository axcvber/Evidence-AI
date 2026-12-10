'use client';

import type { EvalCandidate, EvalCandidateStatus, EvalSet } from '@evidence/shared';
import { evalCandidateStatuses } from '@evidence/shared';
import { Lock, MessageSquareWarning } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AddCaseDialog } from './add-case-dialog';
import { useDismissEvalCandidate, useEvalCandidates } from '../api/queries';

const statusLabels: Record<EvalCandidateStatus, string> = {
  open: 'To review',
  added: 'Added',
  dismissed: 'Dismissed',
};

const reasonLabels: Record<string, string> = {
  wrong: 'Wrong',
  incomplete: 'Incomplete',
  bad_source: 'Bad source',
  other: 'Other',
};

/**
 * Downvoted answers members chose to share. Each can become a case of a set (with evidence the
 * admin finds and can read) or be dismissed. Answers drawn from documents the admin can't read
 * stay hidden: the API leaves them out.
 */
export function FeedbackPanel({ sets }: { sets: EvalSet[] }) {
  const [status, setStatus] = useState<EvalCandidateStatus>('open');
  const candidates = useEvalCandidates(status);
  const items = candidates.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Answers members gave a thumbs-down and shared with admins. Turn one into a case so the next
        runs check that question.
      </p>
      <Tabs value={status} onValueChange={(value) => setStatus(value as EvalCandidateStatus)}>
        <TabsList>
          {evalCandidateStatuses.map((s) => (
            <TabsTrigger key={s} value={s}>
              {statusLabels[s]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {candidates.error && <ApiErrorAlert error={candidates.error} capability="evals.run" />}
      {candidates.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : items.length === 0 ? (
        <p className="rounded-md border p-6 text-center text-sm text-muted-foreground">
          {status === 'open'
            ? 'Nothing shared to review.'
            : `Nothing ${statusLabels[status].toLowerCase()} yet.`}
        </p>
      ) : (
        <ol className="divide-y rounded-md border" aria-label="Shared answers">
          {items.map((candidate) => (
            <CandidateItem key={candidate.id} candidate={candidate} sets={sets} />
          ))}
        </ol>
      )}
      {candidates.hasNextPage && (
        <Button
          variant="outline"
          onClick={() => void candidates.fetchNextPage()}
          disabled={candidates.isFetchingNextPage}
        >
          Load more
        </Button>
      )}
    </div>
  );
}

function Hidden({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <Lock className="size-3" /> {children}
    </span>
  );
}

function CandidateItem({ candidate, sets }: { candidate: EvalCandidate; sets: EvalSet[] }) {
  const dismiss = useDismissEvalCandidate();
  const c = candidate;
  return (
    <li className="space-y-3 p-4 text-sm" aria-label={c.question}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <MessageSquareWarning className="size-4" />
        <span>{c.sharedBy ?? 'A former member'}</span>
        <span>·</span>
        <time dateTime={c.createdAt}>
          {new Date(c.createdAt).toLocaleString(undefined, {
            dateStyle: 'medium',
            timeStyle: 'short',
          })}
        </time>
        {c.feedbackReason && (
          <Badge variant="outline">{reasonLabels[c.feedbackReason] ?? c.feedbackReason}</Badge>
        )}
        <span>
          asked as {c.askAs.groups.length > 0 ? c.askAs.groups.join(', ') : 'a member in no group'}
        </span>
      </div>

      {c.history.map((turn, i) => (
        <p key={i} className="text-muted-foreground">
          <span className="font-medium">
            {turn.role === 'user' ? 'Earlier question' : 'Earlier answer'}:
          </span>{' '}
          {turn.hidden ? (
            <Hidden>hidden: it used documents you can&apos;t read</Hidden>
          ) : (
            turn.content
          )}
        </p>
      ))}
      <p className="font-medium">{c.question}</p>

      <div className="space-y-1 rounded-md bg-muted/50 p-3">
        <div className="text-xs text-muted-foreground">
          Answer · {c.answerStatus.replace('_', ' ')}
        </div>
        {c.answerHidden ? (
          <Hidden>Answer hidden: it used documents you can&apos;t read.</Hidden>
        ) : (
          <p className="whitespace-pre-wrap">{c.answer}</p>
        )}
        {c.sources.length > 0 && (
          <ol className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-xs text-muted-foreground">
            {c.sources.map((source, i) => (
              <li key={i}>
                [{i + 1}]{' '}
                {source.available ? (
                  source.documentTitle
                ) : (
                  <Hidden>a document you can&apos;t read</Hidden>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>

      {c.comment && (
        <blockquote className="border-l-2 pl-3">
          <span className="text-xs text-muted-foreground">Their comment</span>
          <div>“{c.comment}”</div>
        </blockquote>
      )}

      {c.status === 'open' ? (
        <div className="flex gap-2">
          <AddCaseDialog candidate={c} sets={sets} />
          <Button
            variant="outline"
            size="sm"
            disabled={dismiss.isPending}
            onClick={() =>
              dismiss.mutate(c.id, {
                onSuccess: () => toast.success('Dismissed'),
                onError: (error) => toast.error(error.message),
              })
            }
          >
            Dismiss
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {c.status === 'added' ? 'Added as a case' : 'Dismissed'}
          {c.reviewedAt &&
            ` on ${new Date(c.reviewedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}`}
        </p>
      )}
    </li>
  );
}
