'use client';

import type { EvalCandidate, EvalSet } from '@evidence/shared';
import { MessageSquareWarning } from 'lucide-react';
import { toast } from 'sonner';
import { LocalTime } from '@/components/local-time';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useDismissEvalCandidate } from '../../../api/queries';
import { answerStatusLabel, askedAs } from '../../../lib/case-types';
import { EarlierTurns, Hidden } from '../../shared/earlier-turns';
import { AddCaseDialog } from './add-case-dialog';

const reasonLabels: Record<string, string> = {
  wrong: 'Wrong',
  incomplete: 'Incomplete',
  bad_source: 'Bad source',
  other: 'Other',
};

/**
 * One shared answer: who shared it and why, the conversation before it, the question, the
 * answer and its sources (hidden when they use documents the admin can't read), their comment,
 * and the actions: add it as a case or dismiss it.
 */
export function CandidateItem({ candidate, sets }: { candidate: EvalCandidate; sets: EvalSet[] }) {
  const dismiss = useDismissEvalCandidate();
  const c = candidate;
  return (
    <li className="space-y-3 p-4 text-sm" aria-label={c.question}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <MessageSquareWarning className="size-4" />
        <span>{c.sharedBy ?? 'A former member'}</span>
        <span>·</span>
        <LocalTime iso={c.createdAt} format="dateTime" />
        {c.feedbackReason && (
          <Badge variant="outline">{reasonLabels[c.feedbackReason] ?? c.feedbackReason}</Badge>
        )}
        <span>{askedAs(c.askAs.groups)}</span>
      </div>

      <EarlierTurns turns={c.history} />
      <p className="font-medium">{c.question}</p>

      <div className="space-y-1 rounded-md bg-muted/50 p-3">
        <div className="text-xs text-muted-foreground">
          Answer · {answerStatusLabel(c.answerStatus)}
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
          {c.reviewedAt && (
            <>
              {' on '}
              <LocalTime iso={c.reviewedAt} format="date" />
            </>
          )}
        </p>
      )}
    </li>
  );
}
