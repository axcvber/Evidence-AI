'use client';

import type { EvalRun } from '@evidence/shared';
import { CircleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { useLocalTime } from '@/components/local-time';
import { PageHeader } from '@/components/page-header';
import { configSummary, usd } from '../../lib/metric-format';
import { RunStatus } from '../shared/run-status';

/** The run's title, setup and status, its error if it failed, and the facts of its index. */
export function RunHeader({ run }: { run: EvalRun }) {
  const when = useLocalTime(run.createdAt, 'dateTime');
  return (
    <>
      <PageHeader
        title={when ? `${run.evalSetName} · ${when}` : run.evalSetName}
        description={configSummary(run.config)}
        actions={<RunStatus run={run} />}
      />
      {run.error && (
        <p className="flex items-center gap-2 text-sm text-destructive" role="alert">
          <CircleAlert className="size-4 shrink-0" /> {run.error}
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

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  );
}
