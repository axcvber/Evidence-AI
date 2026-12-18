'use client';

import type { EvalRun } from '@evidence/shared';
import { ROUTES } from '@evidence/shared';
import { MoreHorizontal, ShieldAlert, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { LocalTime, useLocalTime } from '@/components/local-time';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TableCell, TableRow } from '@/components/ui/table';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { configSummary, pct, usd } from '../../../lib/metric-format';
import { isActive } from '../../../lib/runs';
import { RunStatus } from '../../shared/run-status';

/** One run in the list: tick it to compare, open it, read its headline metrics, delete it. */
export function RunRow({
  run,
  selected,
  onToggle,
  onDelete,
  deleting,
}: {
  run: EvalRun;
  selected: boolean;
  onToggle: () => void;
  onDelete: () => void;
  deleting: boolean;
}) {
  const routes = ROUTES.WORKSPACE(useWorkspace().workspace.slug);
  const when = useLocalTime(run.createdAt, 'dateTime');
  const overall = run.metrics?.overall;
  return (
    <TableRow>
      <TableCell>
        <input
          type="checkbox"
          className="size-4 accent-primary"
          aria-label={`Select the run of ${when} to compare`}
          checked={selected}
          onChange={onToggle}
        />
      </TableCell>
      <TableCell>
        <Link className="font-medium hover:underline" href={routes.EVAL_RUN(run.id)}>
          <LocalTime iso={run.createdAt} format="dateTime" />
        </Link>
        <div className="text-xs text-muted-foreground">{run.evalSetName}</div>
        {/* Narrow screens: the setup goes under the run; the metrics are on its page. */}
        <div className="text-xs text-muted-foreground md:hidden">{configSummary(run.config)}</div>
      </TableCell>
      <TableCell className="hidden text-sm md:table-cell">{configSummary(run.config)}</TableCell>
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
            <DropdownMenuItem disabled={isActive(run) || deleting} onSelect={onDelete}>
              <Trash2 /> Delete run
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  );
}
