'use client';

import type { UsageLevel, UsageReport } from '@evidence/shared';
import { previousUsageMonths, ROUTES, usageMonthOf, withQuery } from '@evidence/shared';
import { Ban, CircleCheck, Infinity as NoLimit, TriangleAlert } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { ApiErrorAlert, RoleRequired } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { DailyCostChart } from './daily-cost-chart';
import { useUsageReport } from '../api/queries';
import {
  categoryLabels,
  formatCompact,
  formatCount,
  formatDay,
  formatMonth,
  formatMs,
  formatPercent,
  formatUsd,
  levelLabels,
} from '../lib/usage-format';

export function UsagePage() {
  if (!useCan('usage.view')) return <RoleRequired capability="usage.view" />;
  return <Usage />;
}

function Usage() {
  const params = useSearchParams();
  const router = useRouter();
  const routes = ROUTES.WORKSPACE(useWorkspace().workspace.slug);
  const current = usageMonthOf(new Date());
  const month = params.get('month') ?? undefined;
  const report = useUsageReport(month);

  const monthPicker = (
    <Select
      value={month ?? current}
      onValueChange={(value) =>
        router.replace(
          withQuery(routes.SETTINGS.USAGE, { month: value === current ? undefined : value }),
        )
      }
    >
      <SelectTrigger className="w-44" aria-label="Month">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {previousUsageMonths(current, 12).map((m) => (
          <SelectItem key={m} value={m}>
            {formatMonth(m)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <>
      <PageHeader
        title="Usage"
        description="What the workspace's AI calls cost, how questions went, and what the documents couldn't answer. Months are calendar months in UTC."
        actions={monthPicker}
      />
      {report.error && <ApiErrorAlert error={report.error} capability="usage.view" />}
      {report.isPending && <Skeleton className="h-64 w-full" />}
      {report.data && <Report report={report.data} />}
    </>
  );
}

function Report({ report }: { report: UsageReport }) {
  const { spend, questions } = report;
  return (
    <div className="space-y-6">
      <SpendCard report={report} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Questions"
          value={formatCount(questions.total)}
          detail={`${formatPercent(questions.answered, questions.total)} answered · ${formatCount(questions.notFound)} not found · ${formatCount(questions.failed + questions.stopped)} failed or stopped`}
        />
        <Stat
          label="Tokens"
          value={formatCompact(spend.inputTokens + spend.outputTokens)}
          detail={`${formatCompact(spend.inputTokens)} in · ${formatCompact(spend.outputTokens)} out`}
        />
        <Stat
          label="Cost"
          value={formatUsd(spend.costUsd)}
          detail={`${formatCount(spend.calls)} AI calls`}
        />
        <Stat
          label="Answer time (p95)"
          value={formatMs(questions.latencyP95Ms)}
          detail={`Median ${formatMs(questions.latencyP50Ms)} · first words p95 ${formatMs(questions.firstTokenP95Ms)}`}
        />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Cost per day</CardTitle>
        </CardHeader>
        <CardContent>
          <DailyCostChart days={spend.daily} />
        </CardContent>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <BreakdownCard
          title="By purpose"
          rows={spend.byCategory.map((row) => ({
            key: row.category,
            label: categoryLabels[row.category],
            ...row,
          }))}
        />
        <BreakdownCard
          title="By model"
          rows={spend.byModel.map((row) => ({
            key: `${row.provider}:${row.model}`,
            label: `${row.provider} · ${row.model}`,
            ...row,
          }))}
        />
      </div>
      <MembersCard report={report} />
      <UnansweredCard report={report} />
    </div>
  );
}

const levelIcons: Record<UsageLevel, ReactNode> = {
  unlimited: <NoLimit className="size-4" aria-hidden />,
  ok: <CircleCheck className="size-4" aria-hidden />,
  warning: <TriangleAlert className="size-4" aria-hidden />,
  exceeded: <Ban className="size-4" aria-hidden />,
};

const levelText: Record<UsageLevel, string> = {
  unlimited: 'text-muted-foreground',
  ok: 'text-muted-foreground',
  warning: 'text-warning',
  exceeded: 'text-destructive',
};

const levelBar: Record<UsageLevel, string> = {
  unlimited: 'bg-primary',
  ok: 'bg-primary',
  warning: 'bg-warning',
  exceeded: 'bg-destructive',
};

/** The level with an icon and words, never colour alone. */
function Level({ level }: { level: UsageLevel }) {
  return (
    <span className={`inline-flex items-center gap-1 text-sm ${levelText[level]}`}>
      {levelIcons[level]}
      {levelLabels[level]}
    </span>
  );
}

function SpendCard({ report }: { report: UsageReport }) {
  const { limits, spend, workspaceLevel } = report;
  const limit = limits.workspaceMonthlyUsd;
  const used = spend.costUsd + spend.reservedUsd;
  const share = limit ? Math.min(1, used / limit) : 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Monthly spend</CardTitle>
        <CardDescription>
          The limits are set where the app is deployed and can&apos;t be changed here.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-2xl font-semibold tabular-nums">
            {formatUsd(spend.costUsd)}
            {limit !== null && (
              <span className="text-base font-normal text-muted-foreground">
                {' '}
                of {formatUsd(limit)}
              </span>
            )}
          </p>
          <Level level={workspaceLevel} />
        </div>
        {limit !== null && (
          <div
            className="h-2 overflow-hidden rounded-full bg-muted"
            role="meter"
            aria-label="Share of the monthly limit used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(share * 100)}
          >
            <div
              className={`h-full rounded-full ${levelBar[workspaceLevel]}`}
              style={{ width: `${String(share * 100)}%` }}
            />
          </div>
        )}
        <p className="text-sm text-muted-foreground">
          {workspaceLevel === 'exceeded'
            ? `The workspace has reached its limit: AI calls are refused until ${formatDay(report.resetsAt)}.`
            : workspaceLevel === 'warning'
              ? `Over 80% of the workspace limit is used; AI calls are refused once it is reached. It resets on ${formatDay(report.resetsAt)}.`
              : limit === null
                ? 'No workspace limit is set.'
                : `Resets on ${formatDay(report.resetsAt)}.`}
          {spend.reservedUsd > 0 &&
            ` ${formatUsd(spend.reservedUsd)} more is held by calls running now.`}
          {limits.memberMonthlyUsd !== null &&
            ` Each member's questions can spend up to ${formatUsd(limits.memberMonthlyUsd)} a month.`}
        </p>
      </CardContent>
    </Card>
  );
}

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card className="gap-1 py-4">
      <CardContent className="space-y-1 px-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-xl font-semibold tabular-nums">{value}</div>
        <div className="text-xs text-muted-foreground">{detail}</div>
      </CardContent>
    </Card>
  );
}

function BreakdownCard({
  title,
  rows,
}: {
  title: string;
  rows: { key: string; label: string; costUsd: number; calls: number; tokens: number }[];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No AI calls this month.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead />
                <TableHead className="text-right">Calls</TableHead>
                <TableHead className="text-right">Tokens</TableHead>
                <TableHead className="text-right">Cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.key}>
                  <TableCell className="whitespace-normal">{row.label}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(row.calls)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCompact(row.tokens)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatUsd(row.costUsd)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function MembersCard({ report }: { report: UsageReport }) {
  const limit = report.limits.memberMonthlyUsd;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Spend per member</CardTitle>
        <CardDescription>
          What each member&apos;s own questions cost
          {limit !== null ? `, against the ${formatUsd(limit)} member limit` : ''}. Indexing and
          evals count only for the workspace.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {report.members.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody asked anything this month.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Member</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                {limit !== null && <TableHead className="text-right">Of limit</TableHead>}
                {limit !== null && <TableHead>Status</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.members.map((member) => (
                <TableRow key={member.userId}>
                  <TableCell>
                    {member.name ?? <span className="text-muted-foreground">A former member</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatUsd(member.costUsd)}
                  </TableCell>
                  {limit !== null && (
                    <TableCell className="text-right tabular-nums">
                      {formatPercent(member.costUsd, limit)}
                    </TableCell>
                  )}
                  {limit !== null && (
                    <TableCell>
                      <Level level={member.level} />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function UnansweredCard({ report }: { report: UsageReport }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Top unanswered questions</CardTitle>
        <CardDescription>
          Questions the documents couldn&apos;t answer, most asked first: gaps a new document could
          fill. Who asked is never shown.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {report.unanswered.length === 0 ? (
          <p className="text-sm text-muted-foreground">Every question found an answer.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Question</TableHead>
                <TableHead className="text-right">Asked</TableHead>
                <TableHead className="hidden text-right sm:table-cell">People</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Last asked</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.unanswered.map((entry) => (
                <TableRow key={entry.question}>
                  <TableCell className="whitespace-normal">
                    {entry.question}
                    {/* Narrow screens: who and when go under the question. */}
                    <div className="text-xs text-muted-foreground sm:hidden">
                      {formatCount(entry.askers)} {entry.askers === 1 ? 'person' : 'people'} · last{' '}
                      {formatDay(entry.lastAskedAt)}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(entry.timesAsked)}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">
                    {formatCount(entry.askers)}
                  </TableCell>
                  <TableCell className="hidden text-right whitespace-nowrap sm:table-cell">
                    {formatDay(entry.lastAskedAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
