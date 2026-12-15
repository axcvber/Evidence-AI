'use client';

import type { EvalCandidateStatus, EvalSet } from '@evidence/shared';
import { evalCandidateStatuses } from '@evidence/shared';
import { useState } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useEvalCandidates } from '../../../api/queries';
import { CandidateItem } from './candidate-item';

const statusLabels: Record<EvalCandidateStatus, string> = {
  open: 'To review',
  added: 'Added',
  dismissed: 'Dismissed',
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
