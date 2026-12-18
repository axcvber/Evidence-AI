'use client';

import type { UsageLevel } from '@evidence/shared';
import { Ban, Gauge, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMyUsage } from '../api/queries';
import { formatDay, formatPercent, formatUsd } from '../lib/usage-format';

const variants: Record<UsageLevel, 'outline' | 'warning' | 'danger'> = {
  unlimited: 'outline',
  ok: 'outline',
  warning: 'warning',
  exceeded: 'danger',
};

const icons: Record<UsageLevel, typeof Gauge> = {
  unlimited: Gauge,
  ok: Gauge,
  warning: TriangleAlert,
  exceeded: Ban,
};

/**
 * The member's share of their monthly AI allowance (from 80% amber, at 100% red, with an icon
 * either way). Without a member limit it shows only when the workspace's limit is near.
 */
export function AllowanceMeter() {
  const usage = useMyUsage().data;
  if (!usage) return null;
  const { member, workspace } = usage;
  const resets = `Resets on ${formatDay(usage.resetsAt)}.`;

  let level: UsageLevel;
  let text: string;
  let detail: string;
  if (member.limitUsd !== null && workspace.level !== 'exceeded') {
    level = member.level;
    text = formatPercent(member.spentUsd, member.limitUsd);
    detail = `${formatUsd(member.spentUsd)} of your ${formatUsd(member.limitUsd)} monthly AI allowance used. ${resets}`;
  } else if (workspace.level === 'warning' || workspace.level === 'exceeded') {
    level = workspace.level;
    text = workspace.level === 'exceeded' ? 'Limit reached' : 'Over 80%';
    detail = `This workspace has ${workspace.level === 'exceeded' ? 'used all' : 'used over 80%'} of its monthly AI budget. ${resets}`;
  } else {
    return null;
  }
  const Icon = icons[level];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          variant={variants[level]}
          className="h-7 px-2.5 tabular-nums"
          tabIndex={0}
          aria-label={detail}
        >
          <Icon />
          {text}
          <span className="hidden lg:inline">of allowance</span>
        </Badge>
      </TooltipTrigger>
      <TooltipContent>{detail}</TooltipContent>
    </Tooltip>
  );
}
