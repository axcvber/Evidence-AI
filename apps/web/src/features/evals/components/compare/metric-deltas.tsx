import type { EvalMetrics, EvalRun } from '@evidence/shared';
import { evalCaseTypes } from '@evidence/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { caseTypeLabels } from '../../lib/case-types';
import { delta, formatDelta, metricDefs } from '../../lib/metric-format';

type MetricColumn = [string, EvalMetrics | null | undefined, EvalMetrics | null | undefined];

/** Every metric, base → target, overall and per type; the delta says better or worse in words. */
export function MetricDeltas({ base, target }: { base: EvalRun; target: EvalRun }) {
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
