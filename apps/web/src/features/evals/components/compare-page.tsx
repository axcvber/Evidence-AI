'use client';

import type { EvalCaseChange, EvalComparison, EvalMetrics, EvalRun } from '@evidence/shared';
import { evalCaseTypes, ROUTES } from '@evidence/shared';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ApiErrorAlert, RoleRequired } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCan, useWorkspace } from '@/features/workspace/context/workspace-context';
import { caseTypeLabels } from '../lib/case-types';
import {
  configSummary,
  delta,
  formatDelta,
  metricDefs,
  modelLabel,
  pct,
} from '../lib/metric-format';
import { useEvalComparison } from '../api/queries';

const changeLabels: Record<EvalCaseChange, string> = {
  regressed: 'Regressed',
  improved: 'Improved',
  same: 'Same',
  only_base: 'Only in base',
  only_target: 'Only in target',
};

export function ComparePage() {
  const params = useSearchParams();
  const base = params.get('base');
  const target = params.get('target');
  if (!useCan('evals.run')) return <RoleRequired capability="evals.run" />;
  if (!base || !target) {
    return (
      <p className="text-sm text-muted-foreground">Pick two runs to compare on the Evals page.</p>
    );
  }
  return <Compare base={base} target={target} />;
}

function Compare({ base, target }: { base: string; target: string }) {
  const routes = ROUTES.WORKSPACE(useWorkspace().workspace.slug);
  const comparison = useEvalComparison(base, target);
  const [filter, setFilter] = useState<EvalCaseChange | 'all'>('regressed');
  const data = comparison.data;

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
        <Link href={routes.EVALS}>
          <ArrowLeft /> Evals
        </Link>
      </Button>
      <PageHeader title="Compare runs" description={data ? data.base.evalSetName : undefined} />
      {comparison.error && <ApiErrorAlert error={comparison.error} capability="evals.run" />}
      {comparison.isPending && <Skeleton className="h-40 w-full" />}
      {data && (
        <>
          <Setups base={data.base} target={data.target} />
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

function Setups({ base, target }: { base: EvalRun; target: EvalRun }) {
  const routes = ROUTES.WORKSPACE(useWorkspace().workspace.slug);
  const rows: [string, (run: EvalRun) => string][] = [
    [
      'Run',
      (run) =>
        new Date(run.createdAt).toLocaleString(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }),
    ],
    ['Setup', (run) => configSummary(run.config)],
    ['Model', (run) => (run.config.answer ? modelLabel(run.config.model) : 'retrieval only')],
    ['Retrieval', (run) => `${run.config.retrieval}${run.config.rerank ? ' + rerank' : ''}`],
    ['k', (run) => String(run.config.k)],
    ['Cases', (run) => `${String(run.doneCount)}${run.config.smokeOnly ? ' (smoke)' : ''}`],
    [
      'Index',
      (run) =>
        run.index
          ? `${run.index.embeddingModels.join(', ')} · ~${String(run.index.avgChunkTokens)} tokens/chunk`
          : '–',
    ],
  ];
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead />
          <TableHead>Base</TableHead>
          <TableHead>Target</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(([label, value]) => {
          const differs = value(base) !== value(target) && label !== 'Run';
          return (
            <TableRow key={label}>
              <TableCell className="text-muted-foreground">{label}</TableCell>
              <TableCell className="whitespace-normal">
                {label === 'Run' ? (
                  <Link className="underline underline-offset-2" href={routes.EVAL_RUN(base.id)}>
                    {value(base)}
                  </Link>
                ) : (
                  value(base)
                )}
              </TableCell>
              <TableCell
                className={differs ? 'font-medium whitespace-normal' : 'whitespace-normal'}
              >
                {label === 'Run' ? (
                  <Link className="underline underline-offset-2" href={routes.EVAL_RUN(target.id)}>
                    {value(target)}
                  </Link>
                ) : (
                  value(target)
                )}
                {differs && (
                  <Badge variant="outline" className="ml-2">
                    changed
                  </Badge>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

type MetricColumn = [string, EvalMetrics | null | undefined, EvalMetrics | null | undefined];

/** Every metric, base → target, overall and per type; the delta says better or worse in words. */
function MetricDeltas({ base, target }: { base: EvalRun; target: EvalRun }) {
  const columns: MetricColumn[] = [
    ['Overall', base.metrics?.overall, target.metrics?.overall] satisfies MetricColumn,
    ...evalCaseTypes.map((type): MetricColumn => [
      caseTypeLabels[type],
      base.metrics?.byType[type],
      target.metrics?.byType[type],
    ]),
  ].filter(([, a, b]) => Boolean(a) || Boolean(b));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Metrics, base → target</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Metric</TableHead>
              {columns.map(([label]) => (
                <TableHead key={label} className="text-right">
                  {label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {metricDefs.map((def) => (
              <TableRow key={def.key}>
                <TableCell>{def.label}</TableCell>
                {columns.map(([label, a, b]) => {
                  const from = a?.[def.key] ?? null;
                  const to = b?.[def.key] ?? null;
                  const change = delta(from, to, def.higherIsBetter);
                  return (
                    <TableCell key={label} className="text-right tabular-nums">
                      <div>
                        {def.format(from)} → {def.format(to)}
                      </div>
                      {change && change.direction !== 'same' && (
                        <div
                          className={`text-xs ${change.direction === 'better' ? 'text-success' : 'text-danger'}`}
                        >
                          {formatDelta(def.key, change.diff)} {change.direction}
                        </div>
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function CaseChanges({ data, filter }: { data: EvalComparison; filter: EvalCaseChange | 'all' }) {
  const routes = ROUTES.WORKSPACE(useWorkspace().workspace.slug);
  const cases = data.cases.filter((c) => filter === 'all' || c.change === filter);
  if (cases.length === 0) return <p className="text-sm text-muted-foreground">No cases here.</p>;
  const outcome = (side: EvalComparison['cases'][number]['base']) =>
    !side ? '–' : side.failed ? 'error' : side.outcome === null ? '–' : pct(side.outcome);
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
                {outcome(c.base)} <ArrowRight className="size-3" /> {outcome(c.target)}
              </span>
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {pct(c.base?.scores.recallAt10)} → {pct(c.target?.scores.recallAt10)}
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">
              {(c.base?.answerStatus ?? '–').replace('_', ' ')} →{' '}
              {(c.target?.answerStatus ?? '–').replace('_', ' ')}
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
