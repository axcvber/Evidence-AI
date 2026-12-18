'use client';

import type { MyUsage } from '@evidence/shared';
import { Ban, TriangleAlert } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useMyUsage } from '../api/queries';
import { formatDay, formatPercent } from '../lib/usage-format';

/** The Ask page's warning when the member's or the workspace's monthly limit is near. */
export function UsageBanner() {
  const usage = useMyUsage();
  return usage.data ? <UsageNotice usage={usage.data} /> : null;
}

/** Nothing below 80% of both limits; a warning from 80%; refused questions at 100%. */
export function UsageNotice({ usage }: { usage: MyUsage }) {
  const resets = formatDay(usage.resetsAt);
  const { member, workspace } = usage;
  if (workspace.level === 'exceeded' || member.level === 'exceeded') {
    return (
      <Alert variant="destructive">
        <Ban />
        <AlertTitle>Monthly AI limit reached</AlertTitle>
        <AlertDescription>
          {workspace.level === 'exceeded'
            ? 'This workspace has used its AI budget for the month'
            : 'You have used your AI allowance for the month'}
          , so new questions are refused until {resets}. An admin can tell you more.
        </AlertDescription>
      </Alert>
    );
  }
  if (workspace.level === 'warning' || member.level === 'warning') {
    const yours =
      member.level === 'warning' && member.limitUsd !== null
        ? `You have used ${formatPercent(member.spentUsd, member.limitUsd)} of your AI allowance for the month.`
        : null;
    return (
      <Alert variant={'warning'}>
        <TriangleAlert />
        <AlertTitle>Close to the monthly AI limit</AlertTitle>
        <AlertDescription>
          {yours ?? 'This workspace has used over 80% of its AI budget for the month.'} Questions
          are refused once it is reached; it resets on {resets}.
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}
