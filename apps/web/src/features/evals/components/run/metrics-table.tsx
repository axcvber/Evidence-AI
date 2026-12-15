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
import { metricDefs } from '../../lib/metric-format';

/** Every metric, overall and per case type: the run's own table view. */
export function MetricsTable({ run }: { run: EvalRun }) {
  if (!run.metrics) return null;
  const columns: [string, EvalMetrics][] = [['Overall', run.metrics.overall]];
  for (const type of evalCaseTypes) {
    const metrics = run.metrics.byType[type];
    if (metrics) columns.push([caseTypeLabels[type], metrics]);
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Metrics</CardTitle>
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
            <TableRow>
              <TableCell>Cases (errored)</TableCell>
              {columns.map(([label, m]) => (
                <TableCell key={label} className="text-right tabular-nums">
                  {m.cases} ({m.failedCases})
                </TableCell>
              ))}
            </TableRow>
            {metricDefs.map((def) => (
              <TableRow key={def.key}>
                <TableCell>{def.label}</TableCell>
                {columns.map(([label, m]) => (
                  <TableCell key={label} className="text-right tabular-nums">
                    {def.format(m[def.key])}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {run.metrics.overall.rerankFallbacks > 0 && (
          <p className="mt-2 text-sm text-muted-foreground">
            {run.metrics.overall.rerankFallbacks} case(s) fell back to the hybrid order because
            reranking failed: their rerank-dependent scores aren’t representative.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
