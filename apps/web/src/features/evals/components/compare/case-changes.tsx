'use client';

import type { EvalCaseChange, EvalComparison } from '@evidence/shared';
import { ROUTES } from '@evidence/shared';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { answerStatusLabel, caseTypeLabels } from '../../lib/case-types';
import { changeLabels, sideOutcome } from '../../lib/compare';
import { pct } from '../../lib/metric-format';

/** The cases of one tab, base → target, each linking to its case in either run. */
export function CaseChanges({
  data,
  filter,
}: {
  data: EvalComparison;
  filter: EvalCaseChange | 'all';
}) {
  const routes = ROUTES.WORKSPACE(useWorkspace().workspace.slug);
  const cases = data.cases.filter((c) => filter === 'all' || c.change === filter);
  if (cases.length === 0) return <p className="text-sm text-muted-foreground">No cases here.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-10">#</TableHead>
          <TableHead>Question</TableHead>
          <TableHead>Change</TableHead>
          <TableHead className="text-right">Outcome</TableHead>
          <TableHead className="text-right">Recall@10</TableHead>
          <TableHead>Answer</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {cases.map((c) => (
          <TableRow key={c.caseId}>
            <TableCell className="font-mono text-xs text-muted-foreground">
              {c.position + 1}
            </TableCell>
            <TableCell className="max-w-md">
              <div className="truncate font-medium">{c.question}</div>
              <div className="flex gap-2 text-xs">
                <span className="text-muted-foreground">{caseTypeLabels[c.type]}</span>
                <Link
                  className="hover:underline"
                  href={`${routes.EVAL_RUN(data.base.id)}#case-${String(c.position)}`}
                >
                  base
                </Link>
                <Link
                  className="hover:underline"
                  href={`${routes.EVAL_RUN(data.target.id)}#case-${String(c.position)}`}
                >
                  target
                </Link>
              </div>
            </TableCell>
            <TableCell>
              <Badge
                variant={
                  c.change === 'regressed'
                    ? 'destructive'
                    : c.change === 'improved'
                      ? 'secondary'
                      : 'outline'
                }
              >
                {changeLabels[c.change]}
              </Badge>
            </TableCell>
            <TableCell className="text-right tabular-nums">
              <span className="inline-flex items-center gap-1">
                {sideOutcome(c.base)} <ArrowRight className="size-3" /> {sideOutcome(c.target)}
              </span>
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {pct(c.base?.scores.recallAt10)} → {pct(c.target?.scores.recallAt10)}
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">
              {answerStatusLabel(c.base?.answerStatus ?? '–')} →{' '}
              {answerStatusLabel(c.target?.answerStatus ?? '–')}
              {c.target?.scores.leaked && (
                <Badge variant="destructive" className="ml-1">
                  leaked
                </Badge>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
