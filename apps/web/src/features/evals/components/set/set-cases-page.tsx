'use client';

import type { EvalCaseType } from '@evidence/shared';
import { evalCaseTypes } from '@evidence/shared';
import { useState } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useEvalCases, useEvalSets } from '../../api/queries';
import { caseTypeLabels } from '../../lib/case-types';
import { BackToEvals } from '../shared/back-to-evals';
import { EvalsOnly } from '../shared/evals-only';
import { CaseItem } from './case-item';

/** An eval set's cases, all or one type at a time. */
export function SetCasesPage({ setId }: { setId: string }) {
  return (
    <EvalsOnly>
      <SetCases setId={setId} />
    </EvalsOnly>
  );
}

function SetCases({ setId }: { setId: string }) {
  const [type, setType] = useState<EvalCaseType | undefined>();
  const set = useEvalSets().data?.items.find((s) => s.id === setId);
  const cases = useEvalCases(setId, type);
  const items = cases.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <>
      <BackToEvals />
      <PageHeader
        title={set?.name ?? 'Eval set'}
        description={
          set
            ? `${String(set.caseCount)} cases, ${String(set.smokeCount)} in the smoke set`
            : undefined
        }
      />
      <Tabs
        value={type ?? 'all'}
        onValueChange={(value) => setType(value === 'all' ? undefined : (value as EvalCaseType))}
      >
        <TabsList className="flex-wrap">
          <TabsTrigger value="all">All</TabsTrigger>
          {evalCaseTypes.map((t) => (
            <TabsTrigger key={t} value={t}>
              {caseTypeLabels[t]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {cases.error && <ApiErrorAlert error={cases.error} capability="evals.run" />}
      {cases.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <ol className="divide-y rounded-md border">
          {items.map((c) => (
            <CaseItem key={c.id} item={c} />
          ))}
        </ol>
      )}
      {cases.hasNextPage && (
        <Button
          variant="outline"
          onClick={() => void cases.fetchNextPage()}
          disabled={cases.isFetchingNextPage}
        >
          Load more
        </Button>
      )}
    </>
  );
}
