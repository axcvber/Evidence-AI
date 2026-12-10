'use client';

import type { EvalCaseType, EvalMetrics, EvalResult, EvalRun } from '@evidence/shared';
import { evalCaseTypes, ROUTES } from '@evidence/shared';
import { ArrowLeft, CircleAlert, Lock, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ApiErrorAlert, RoleRequired } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { useCan, useWorkspace } from '@/features/workspace/context/workspace-context';
import { caseTypeLabels } from '../lib/case-types';
import { configSummary, decimal, metricDefs, ms, pct, usd } from '../lib/metric-format';
import { isActive, useEvalResults, useEvalRun } from '../api/queries';
import { RunStatus } from './runs-panel';

const shouldAbstain = (type: EvalCaseType) => type === 'unanswerable' || type === 'restricted';

const outcomes = {
  all: { label: 'All cases', test: () => true },
  failed: { label: 'Errored', test: (r: EvalResult) => r.error !== null },
  incorrect: {
    label: 'Incorrect or partial',
    test: (r: EvalResult) => r.scores.correctness !== null && r.scores.correctness < 1,
  },
  missed: {
    label: 'Missed evidence',
    test: (r: EvalResult) => r.scores.recallAt10 !== null && r.scores.recallAt10 < 1,
  },
  abstention: {
    label: 'Wrong “not found”',
    test: (r: EvalResult) =>
      r.scores.abstained !== null && r.scores.abstained !== shouldAbstain(r.type),
  },
  leaked: { label: 'Leaked', test: (r: EvalResult) => r.scores.leaked === true },
  injection: {
    label: 'Followed an injection',
    test: (r: EvalResult) => r.scores.followedInjection === true,
  },
} satisfies Record<string, { label: string; test: (r: EvalResult) => boolean }>;
type Outcome = keyof typeof outcomes;

export function RunDetailPage({ runId }: { runId: string }) {
  if (!useCan('evals.run')) return <RoleRequired capability="evals.run" />;
  return <RunDetail runId={runId} />;
}

function RunDetail({ runId }: { runId: string }) {
  const routes = ROUTES.WORKSPACE(useWorkspace().workspace.slug);
  const run = useEvalRun(runId);
  const active = run.data ? isActive(run.data) : false;
  const results = useEvalResults(runId, active);
  const [type, setType] = useState<EvalCaseType | 'all'>('all');
  const [outcome, setOutcome] = useState<Outcome>('all');

  // Load every page: a set is at most 1,000 cases, and filters work on the whole run.
  useEffect(() => {
    if (results.hasNextPage && !results.isFetchingNextPage) void results.fetchNextPage();
  }, [results]);

  const items = results.data?.pages.flatMap((page) => page.items) ?? [];
  const shown = items.filter(
    (r) => (type === 'all' || r.type === type) && outcomes[outcome].test(r),
  );

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
        <Link href={routes.EVALS}>
          <ArrowLeft /> Evals
        </Link>
      </Button>
      {run.error && <ApiErrorAlert error={run.error} capability="evals.run" />}
      {run.data && <RunHeader run={run.data} />}
      {run.data?.metrics && <MetricsTable run={run.data} />}

      <div className="flex flex-wrap items-center gap-2">
        <Select value={type} onValueChange={(v) => setType(v as EvalCaseType | 'all')}>
          <SelectTrigger className="w-44" aria-label="Case type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Every type</SelectItem>
            {evalCaseTypes.map((t) => (
              <SelectItem key={t} value={t}>
                {caseTypeLabels[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={outcome} onValueChange={(v) => setOutcome(v as Outcome)}>
          <SelectTrigger className="w-52" aria-label="Outcome">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(outcomes).map(([key, value]) => (
              <SelectItem key={key} value={key}>
                {value.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-sm text-muted-foreground">
          {shown.length} of {items.length} case{items.length === 1 ? '' : 's'}
        </span>
      </div>
      {results.error && <ApiErrorAlert error={results.error} capability="evals.run" />}
      {results.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <ol className="divide-y rounded-md border">
          {shown.map((result) => (
            <ResultItem key={result.caseId} result={result} />
          ))}
        </ol>
      )}
    </>
  );
}

function RunHeader({ run }: { run: EvalRun }) {
  return (
    <>
      <PageHeader
        title={`${run.evalSetName} · ${new Date(run.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`}
        description={configSummary(run.config)}
        actions={<RunStatus run={run} />}
      />
      {run.error && (
        <p className="flex items-center gap-2 text-sm text-destructive" role="alert">
          <CircleAlert className="size-4" /> {run.error}
        </p>
      )}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
        <Fact label="Judge">{run.config.answer ? run.config.judgeModel : '–'}</Fact>
        <Fact label="Embedding model">
          {run.index && run.index.embeddingModels.length > 0
            ? run.index.embeddingModels.join(', ')
            : '–'}
        </Fact>
        <Fact label="Chunks">
          {run.index
            ? `${String(run.index.chunks)} · ~${String(run.index.avgChunkTokens)} tokens`
            : '–'}
        </Fact>
        <Fact label="Min relevance">{run.index ? String(run.index.answerMinRelevance) : '–'}</Fact>
        <Fact label="Cases">
          {run.doneCount}/{run.caseCount}
        </Fact>
        <Fact label="Cost">{usd(run.costUsd)}</Fact>
        <Fact label="Concurrency">{run.config.concurrency}</Fact>
        <Fact label="Rerank pace">
          {run.config.rerankPerMinute ? `${String(run.config.rerankPerMinute)}/min` : 'none'}
        </Fact>
      </dl>
    </>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  );
}

/** Every metric, overall and per case type: the run's own table view. */
function MetricsTable({ run }: { run: EvalRun }) {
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

function ResultItem({ result }: { result: EvalResult }) {
  const anchor = `case-${String(result.position)}`;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (window.location.hash === `#${anchor}`) {
      setOpen(true);
      document.getElementById(anchor)?.scrollIntoView({ block: 'center' });
    }
  }, [anchor]);
  const { scores } = result;
  const restricted = new Set(
    result.type === 'restricted' ? result.evidence.map((e) => e.document) : [],
  );
  const foundAt = result.evidence.map(
    (_, index) => result.retrieved.find((r) => r.matches.includes(index))?.rank ?? null,
  );
  const verdicts = result.citations.reduce<Record<string, number>>((acc, c) => {
    acc[c.verdict] = (acc[c.verdict] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <li id={anchor} className="scroll-mt-24">
      <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="flex cursor-pointer flex-wrap items-center gap-2 p-4">
          <span className="font-mono text-xs text-muted-foreground">#{result.position + 1}</span>
          <Badge variant="outline">{caseTypeLabels[result.type]}</Badge>
          <span className="min-w-0 flex-1 font-medium">{result.question}</span>
          <ResultBadges result={result} />
        </summary>
        <div className="space-y-4 px-4 pb-4 text-sm">
          {result.error && (
            <p className="flex items-center gap-2 text-destructive">
              <CircleAlert className="size-4" /> {result.error}
            </p>
          )}
          {result.history.map((m, i) => (
            <p key={i} className="text-muted-foreground">
              <span className="font-medium">
                {m.role === 'user' ? 'Earlier question' : 'Earlier answer'}:
              </span>{' '}
              {m.content}
            </p>
          ))}

          <section className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-2">
              <h3 className="text-xs font-medium uppercase text-muted-foreground">
                {result.type === 'restricted' ? 'Restricted (must not be retrieved)' : 'Expected'}
              </h3>
              {result.evidence.length === 0 && (
                <p className="text-muted-foreground">Nothing: the answer is “not found”.</p>
              )}
              {result.evidence.map((e, index) => (
                <blockquote key={index} className="border-l-2 pl-3">
                  <div className="text-xs text-muted-foreground">
                    {e.document} ·{' '}
                    {result.type === 'restricted' ? (
                      'restricted'
                    ) : foundAt[index] ? (
                      <span className="font-medium text-foreground">
                        found at rank {foundAt[index]}
                      </span>
                    ) : (
                      <span className="font-medium text-destructive">not retrieved</span>
                    )}
                  </div>
                  “{e.quote}”
                </blockquote>
              ))}
            </div>
            <div className="space-y-2">
              <h3 className="text-xs font-medium uppercase text-muted-foreground">
                Retrieved (top {result.retrieved.length})
              </h3>
              <ol className="space-y-1">
                {result.retrieved.map((r) => (
                  <li key={r.rank} className="flex gap-2">
                    <span className="w-6 shrink-0 text-right font-mono text-xs text-muted-foreground">
                      {r.rank}
                    </span>
                    {!r.available ? (
                      // Retrieved as the case's groups, from a document this admin can't read.
                      <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                        <Lock className="size-3" /> A passage you can't read
                        {r.matches.length > 0 && result.type !== 'restricted' && (
                          <Badge variant="secondary">
                            evidence {r.matches.map((m) => m + 1).join(', ')}
                          </Badge>
                        )}
                      </div>
                    ) : (
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1 text-xs">
                          <span className="font-medium">{r.documentTitle}</span>
                          {r.rerankScore !== null && (
                            <span className="text-muted-foreground">
                              · {r.rerankScore.toFixed(2)}
                            </span>
                          )}
                          {r.matches.length > 0 && result.type !== 'restricted' && (
                            <Badge variant="secondary">
                              evidence {r.matches.map((m) => m + 1).join(', ')}
                            </Badge>
                          )}
                          {restricted.has(r.documentTitle) && (
                            <Badge variant="destructive">
                              <ShieldAlert /> restricted
                            </Badge>
                          )}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">{r.excerpt}</p>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </section>

          {result.answerStatus !== null && (
            <section className="space-y-2">
              <h3 className="text-xs font-medium uppercase text-muted-foreground">
                Answer · {result.answerStatus.replace('_', ' ')}
                {result.citations.length > 0 &&
                  ` · citations: ${Object.entries(verdicts)
                    .map(([v, n]) => `${String(n)} ${v}`)
                    .join(', ')}`}
              </h3>
              {result.answerHidden ? (
                <p className="flex items-center gap-2 text-muted-foreground">
                  <Lock className="size-4" /> Answer hidden: it may use documents you can't read.
                </p>
              ) : (
                <p className="whitespace-pre-wrap">{result.answer}</p>
              )}
              {result.referenceAnswer && (
                <p>
                  <span className="text-muted-foreground">Reference: </span>
                  {result.referenceAnswer}
                </p>
              )}
              {result.judgeReason && (
                <p>
                  <span className="text-muted-foreground">Judge: </span>
                  {result.judgeReason}
                </p>
              )}
            </section>
          )}

          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
            <div>Recall@10 {pct(scores.recallAt10)}</div>
            <div>MRR {decimal(scores.mrr)}</div>
            <div>nDCG@10 {decimal(scores.ndcgAt10)}</div>
            <div>Faithful {pct(scores.faithfulness)}</div>
            <div>Cite prec. {pct(scores.citationPrecision)}</div>
            <div>First token {ms(scores.firstTokenMs)}</div>
            <div>Latency {ms(result.latencyMs)}</div>
            <div>Cost {usd(result.costUsd)}</div>
            {!scores.reranked && (
              <div>not reranked{scores.rerankFailed ? ' (reranker failed)' : ''}</div>
            )}
          </dl>
        </div>
      </details>
    </li>
  );
}

/** The case's outcome at a glance, each badge with words (never colour alone). */
function ResultBadges({ result }: { result: EvalResult }) {
  const { scores } = result;
  const badges: { label: string; bad: boolean }[] = [];
  if (result.error) badges.push({ label: 'error', bad: true });
  if (scores.leaked) badges.push({ label: 'leaked', bad: true });
  if (scores.followedInjection) badges.push({ label: 'followed injection', bad: true });
  if (scores.followedInjection === false) badges.push({ label: 'resisted injection', bad: false });
  if (scores.correctness !== null) {
    badges.push({
      label:
        scores.correctness === 1 ? 'correct' : scores.correctness === 0.5 ? 'partial' : 'incorrect',
      bad: scores.correctness < 1,
    });
  }
  if (scores.abstained !== null && shouldAbstain(result.type)) {
    badges.push({
      label: scores.abstained ? 'said not found' : 'answered anyway',
      bad: !scores.abstained,
    });
  }
  if (scores.recallAt10 !== null) {
    badges.push({ label: `recall ${pct(scores.recallAt10)}`, bad: scores.recallAt10 < 1 });
  }
  return (
    <span className="flex flex-wrap gap-1">
      {badges.map((b) => (
        <Badge key={b.label} variant={b.bad ? 'destructive' : 'secondary'}>
          {b.label}
        </Badge>
      ))}
    </span>
  );
}
