'use client';

import type { EvalRun, EvalSet } from '@evidence/shared';
import { ROUTES, withQuery } from '@evidence/shared';
import { GitCompare } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import type { MetricKey } from '../../../lib/metric-format';
import { useDeleteEvalRun, useEvalRuns } from '../../../api/queries';
import { RunRow } from './run-row';
import { StartRunDialog } from './start-run-dialog';
import { TrendTile } from './trend-tile';

const TREND_METRICS: MetricKey[] = [
  'recallAt10',
  'mrr',
  'faithfulness',
  'correctness',
  'abstention',
];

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
            {items.map((run) => (
              <RunRow
                key={run.id}
                run={run}
                selected={selected.includes(run.id)}
                onToggle={() => toggle(run.id)}
                onDelete={() => {
                  if (!window.confirm('Delete this run and its results?')) return;
                  remove.mutate(run.id, {
                    onSuccess: () => toast.success('Run deleted'),
                    onError: (error) => toast.error(error.message),
                  });
                }}
                deleting={remove.isPending}
              />
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
