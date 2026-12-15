'use client';

import type { EvalCaseChange } from '@evidence/shared';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useEvalComparison } from '../../api/queries';
import { changeLabels } from '../../lib/compare';
import { BackToEvals } from '../shared/back-to-evals';
import { EvalsOnly } from '../shared/evals-only';
import { CaseChanges } from './case-changes';
import { MetricDeltas } from './metric-deltas';
import { RunSetups } from './run-setups';

/** Two runs of a set (`?base=…&target=…`): their setups, metric changes and case by case. */
export function ComparePage() {
  const params = useSearchParams();
  const base = params.get('base');
  const target = params.get('target');
  return (
    <EvalsOnly>
      {base && target ? (
        <Compare base={base} target={target} />
      ) : (
        <p className="text-sm text-muted-foreground">Pick two runs to compare on the Evals page.</p>
      )}
    </EvalsOnly>
  );
}

function Compare({ base, target }: { base: string; target: string }) {
  const comparison = useEvalComparison(base, target);
  const [filter, setFilter] = useState<EvalCaseChange | 'all'>('regressed');
  const data = comparison.data;

  return (
    <>
      <BackToEvals />
      <PageHeader title="Compare runs" description={data ? data.base.evalSetName : undefined} />
      {comparison.error && <ApiErrorAlert error={comparison.error} capability="evals.run" />}
      {comparison.isPending && <Skeleton className="h-40 w-full" />}
      {data && (
        <>
          <RunSetups base={data.base} target={data.target} />
          <MetricDeltas base={data.base} target={data.target} />
          <Tabs value={filter} onValueChange={(v) => setFilter(v as EvalCaseChange | 'all')}>
            <TabsList className="h-auto flex-wrap justify-start">
              {(['regressed', 'improved', 'same', 'only_base', 'only_target'] as const)
                .filter(
                  (change) =>
                    change === 'regressed' || change === 'improved' || data.counts[change] > 0,
                )
                .map((change) => (
                  <TabsTrigger key={change} value={change}>
                    {changeLabels[change]} ({data.counts[change]})
                  </TabsTrigger>
                ))}
              <TabsTrigger value="all">All ({data.cases.length})</TabsTrigger>
            </TabsList>
          </Tabs>
          <CaseChanges data={data} filter={filter} />
        </>
      )}
    </>
  );
}
