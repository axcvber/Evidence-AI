import type { EvalRun } from '@evidence/shared';
import { Badge } from '@/components/ui/badge';
import { isActive } from '../../lib/runs';

/** A run's status as a badge: progress while it runs, its error on hover when it failed. */
export function RunStatus({ run }: { run: EvalRun }) {
  if (isActive(run)) {
    return (
      <Badge variant="secondary">
        {run.status} {run.doneCount}/{run.caseCount}
      </Badge>
    );
  }
  return (
    <Badge
      variant={run.status === 'failed' ? 'destructive' : 'outline'}
      title={run.error ?? undefined}
    >
      {run.status}
    </Badge>
  );
}
