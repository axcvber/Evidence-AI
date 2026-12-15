'use client';

import type { EvalRun } from '@evidence/shared';
import { ROUTES } from '@evidence/shared';
import Link from 'next/link';
import { LocalTime } from '@/components/local-time';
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
import { configSummary, modelLabel } from '../../lib/metric-format';

/** What each run varied; a setting that differs between them is marked "changed". */
const settings: [string, (run: EvalRun) => string][] = [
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

/** The two runs side by side: when each ran (linking to it), then their settings. */
export function RunSetups({ base, target }: { base: EvalRun; target: EvalRun }) {
  const routes = ROUTES.WORKSPACE(useWorkspace().workspace.slug);
  const runLink = (run: EvalRun) => (
    <Link className="underline underline-offset-2" href={routes.EVAL_RUN(run.id)}>
      <LocalTime iso={run.createdAt} format="dateTime" />
    </Link>
  );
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
        <TableRow>
          <TableCell className="text-muted-foreground">Run</TableCell>
          <TableCell className="whitespace-normal">{runLink(base)}</TableCell>
          <TableCell className="whitespace-normal">{runLink(target)}</TableCell>
        </TableRow>
        {settings.map(([label, value]) => {
          const differs = value(base) !== value(target);
          return (
            <TableRow key={label}>
              <TableCell className="text-muted-foreground">{label}</TableCell>
              <TableCell className="whitespace-normal">{value(base)}</TableCell>
              <TableCell
                className={differs ? 'font-medium whitespace-normal' : 'whitespace-normal'}
              >
                {value(target)}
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
