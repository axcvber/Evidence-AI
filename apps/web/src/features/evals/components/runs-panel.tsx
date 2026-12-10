'use client';

import type { EvalRun, EvalSet } from '@evidence/shared';
import { ROUTES, withQuery } from '@evidence/shared';
import { GitCompare, MoreHorizontal, ShieldAlert, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import type { MetricKey } from '../lib/metric-format';
import { configSummary, pct, usd } from '../lib/metric-format';
import { isActive, useDeleteEvalRun, useEvalRuns } from '../api/queries';
import { StartRunDialog } from './start-run-dialog';
import { TrendTile } from './trend-tile';

const TREND_METRICS: MetricKey[] = [
  'recallAt10',
  'mrr',
  'faithfulness',
  'correctness',
  'abstention',
];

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

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Trends of a set's completed runs, and every run (newest first), two of which can be compared. */
export function RunsPanel({ sets }: { sets: EvalSet[] }) {
  const routes = ROUTES.WORKSPACE(useWorkspace().workspace.slug);
  const router = useRouter();
  const [chosen, setSetId] = useState<string | undefined>(sets[0]?.id);
  const setId = sets.some((set) => set.id === chosen) ? chosen : sets[0]?.id;
  const runs = useEvalRuns(setId);
  const remove = useDeleteEvalRun();
  const [selected, setSelected] = useState<string[]>([]);

  const items = runs.data?.items ?? [];
  // Oldest first for the trend lines.
  const completed = items.filter((run) => run.status === 'completed').reverse();
  const toggle = (id: string) =>
    setSelected((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now.slice(-1), id]));
  // Compare older → newer, whichever order they were ticked in.
  const compare = () => {
    const [a, b] = selected
      .map((id) => items.find((run) => run.id === id))
      .filter((run): run is EvalRun => run !== undefined)
      .sort((x, y) => x.createdAt.localeCompare(y.createdAt));
    if (a && b) router.push(withQuery(routes.EVAL_COMPARE, { base: a.id, target: b.id }));
  };
  const comparable =
    selected.length === 2 &&
    new Set(selected.map((id) => items.find((run) => run.id === id)?.evalSetId)).size === 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={setId}
          onValueChange={(value) => {
            setSetId(value);
            setSelected([]);
          }}
        >
          <SelectTrigger className="w-64" aria-label="Eval set">
            <SelectValue placeholder="Choose a set" />
          </SelectTrigger>
          <SelectContent>
            {sets.map((set) => (
              <SelectItem key={set.id} value={set.id}>
                {set.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" disabled={!comparable} onClick={compare}>
            <GitCompare /> Compare
          </Button>
          <StartRunDialog sets={sets} defaultSetId={setId} />
        </div>
      </div>

      {completed.length > 0 && (
        <section aria-label="Metric trends" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {TREND_METRICS.map((metric) => (
            <TrendTile key={metric} metric={metric} runs={completed} />
          ))}
        </section>
      )}

      {runs.error && <ApiErrorAlert error={runs.error} capability="evals.run" />}
      {runs.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No runs of this set yet. Start one with “Run eval”.
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <span className="sr-only">Select to compare</span>
              </TableHead>
              <TableHead>Run</TableHead>
              <TableHead className="hidden md:table-cell">Setup</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden md:table-cell text-right">Recall@10</TableHead>
              <TableHead className="hidden md:table-cell text-right">Correct</TableHead>
              <TableHead className="hidden md:table-cell text-right">Faithful</TableHead>
              <TableHead className="text-right">Leaked</TableHead>
              <TableHead className="hidden md:table-cell text-right">Cost</TableHead>
              <TableHead className="w-8" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((run) => {
              const overall = run.metrics?.overall;
              return (
                <TableRow key={run.id}>
                  <TableCell>
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      aria-label={`Select the run of ${formatDate(run.createdAt)} to compare`}
                      checked={selected.includes(run.id)}
                      onChange={() => toggle(run.id)}
                    />
                  </TableCell>
                  <TableCell>
                    <Link className="font-medium hover:underline" href={routes.EVAL_RUN(run.id)}>
                      {formatDate(run.createdAt)}
                    </Link>
                    <div className="text-xs text-muted-foreground">{run.evalSetName}</div>
                    {/* Narrow screens: the setup goes under the run; the metrics are on its page. */}
                    <div className="text-xs text-muted-foreground md:hidden">
                      {configSummary(run.config)}
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-sm md:table-cell">
                    {configSummary(run.config)}
                  </TableCell>
                  <TableCell>
                    <RunStatus run={run} />
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                    {pct(overall?.recallAt10)}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                    {pct(overall?.correctness)}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                    {pct(overall?.faithfulness)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {overall ? (
                      overall.leakedCases > 0 ? (
                        <span className="inline-flex items-center gap-1 font-medium text-danger">
                          <ShieldAlert className="size-4" /> {overall.leakedCases}
                        </span>
                      ) : (
                        '0'
                      )
                    ) : (
                      '–'
                    )}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                    {usd(run.costUsd)}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label="Run actions">
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          disabled={isActive(run) || remove.isPending}
                          onSelect={() => {
                            if (!window.confirm('Delete this run and its results?')) return;
                            remove.mutate(run.id, {
                              onSuccess: () => toast.success('Run deleted'),
                              onError: (error) => toast.error(error.message),
                            });
                          }}
                        >
                          <Trash2 /> Delete run
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
