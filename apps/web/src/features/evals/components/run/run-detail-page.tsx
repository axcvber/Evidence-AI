'use client';

import type { EvalCaseType } from '@evidence/shared';
import { useEffect, useState } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { Skeleton } from '@/components/ui/skeleton';
import { useEvalResults, useEvalRun } from '../../api/queries';
import { type Outcome, outcomes } from '../../lib/result-outcomes';
import { isActive } from '../../lib/runs';
import { BackToEvals } from '../shared/back-to-evals';
import { EvalsOnly } from '../shared/evals-only';
import { MetricsTable } from './metrics-table';
import { ResultFilters } from './result-filters';
import { ResultItem } from './result-item';
import { RunHeader } from './run-header';

/** One eval run: its setup and metrics, then every case, filterable by type and outcome. */
export function RunDetailPage({ runId }: { runId: string }) {
  return (
    <EvalsOnly>
      <RunDetail runId={runId} />
    </EvalsOnly>
  );
}

function RunDetail({ runId }: { runId: string }) {
  const run = useEvalRun(runId);
  const active = run.data ? isActive(run.data) : false;
  const results = useEvalResults(runId, active);
  const [type, setType] = useState<EvalCaseType | 'all'>('all');
  const [outcome, setOutcome] = useState<Outcome>('all');

  // Load every page: a set is at most 1,000 cases, and filters work on the whole run.
  useEffect(() => {
    if (results.hasNextPage && !results.isFetchingNextPage) void results.fetchNextPage();
  }, [results]);

  const items = results.data?.pages.flatMap((page) => page.items) ?? [];
  const shown = items.filter(
    (r) => (type === 'all' || r.type === type) && outcomes[outcome].test(r),
  );

  return (
    <>
      <BackToEvals />
      {run.error && <ApiErrorAlert error={run.error} capability="evals.run" />}
      {run.data && <RunHeader run={run.data} />}
      {run.data?.metrics && <MetricsTable run={run.data} />}
      <ResultFilters
        type={type}
        onTypeChange={setType}
        outcome={outcome}
        onOutcomeChange={setOutcome}
        shown={shown.length}
        total={items.length}
      />
      {results.error && <ApiErrorAlert error={results.error} capability="evals.run" />}
      {results.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <ol className="divide-y rounded-md border">
          {shown.map((result) => (
            <ResultItem key={result.caseId} result={result} />
          ))}
        </ol>
      )}
    </>
  );
}
