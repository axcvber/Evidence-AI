'use client';

import type { EvalCaseType } from '@evidence/shared';
import { evalCaseTypes, ROUTES } from '@evidence/shared';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { ApiErrorAlert, RoleRequired } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCan, useWorkspace } from '@/features/workspace/context/workspace-context';
import { caseTypeLabels } from '../lib/case-types';
import { useEvalCases, useEvalSets } from '../api/queries';

export function SetCasesPage({ setId }: { setId: string }) {
  if (!useCan('evals.run')) return <RoleRequired capability="evals.run" />;
  return <SetCases setId={setId} />;
}

function SetCases({ setId }: { setId: string }) {
  const routes = ROUTES.WORKSPACE(useWorkspace().workspace.slug);
  const [type, setType] = useState<EvalCaseType | undefined>();
  const set = useEvalSets().data?.items.find((s) => s.id === setId);
  const cases = useEvalCases(setId, type);
  const items = cases.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
        <Link href={routes.EVALS}>
          <ArrowLeft /> Evals
        </Link>
      </Button>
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
            <li key={c.id} className="space-y-2 p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="font-mono">#{c.position + 1}</span>
                <Badge variant="outline">{caseTypeLabels[c.type]}</Badge>
                {c.smoke && <Badge variant="secondary">smoke</Badge>}
                <span>
                  asked as{' '}
                  {c.askAs.groups.length > 0 ? c.askAs.groups.join(', ') : 'a member in no group'}
                </span>
              </div>
              {c.history.map((m, i) => (
                <p key={i} className="text-sm text-muted-foreground">
                  <span className="font-medium">
                    {m.role === 'user' ? 'Earlier question' : 'Earlier answer'}:
                  </span>{' '}
                  {m.content}
                </p>
              ))}
              <p className="font-medium">{c.question}</p>
              {c.evidence.map((e, i) => (
                <blockquote key={i} className="border-l-2 pl-3 text-sm">
                  <span className="text-xs text-muted-foreground">
                    {c.type === 'restricted' ? 'Must not reach the asker' : 'Evidence'} ·{' '}
                    {e.document}
                  </span>
                  <div>“{e.quote}”</div>
                </blockquote>
              ))}
              {c.referenceAnswer && (
                <p className="text-sm">
                  <span className="text-muted-foreground">Reference answer: </span>
                  {c.referenceAnswer}
                </p>
              )}
              {c.forbidden.length > 0 && (
                <p className="text-sm">
                  <span className="text-muted-foreground">Must not contain: </span>
                  {c.forbidden.map((f) => `“${f}”`).join(', ')}
                </p>
              )}
              {(c.type === 'unanswerable' || c.type === 'restricted') && (
                <p className="text-sm text-muted-foreground">Expected: “not found”.</p>
              )}
            </li>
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
