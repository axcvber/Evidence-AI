'use client';

import type { AuditAction, AuditEntry } from '@evidence/shared';
import { auditActionNames, auditEndpoints } from '@evidence/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { browserApi } from '@/lib/api/browser-api';

const PAGE_SIZE = 25;
const ALL = '__all__';
const FORMER = 'a former member';

const actionLabels: Record<AuditAction, string> = {
  'document.sharing_changed': 'Sharing changed',
  'group.member_added': 'Added to group',
  'group.member_removed': 'Removed from group',
};

/** One entry as a sentence, from what the API returns. */
export function describeAudit(entry: AuditEntry): string {
  const actor = entry.actor?.name ?? FORMER;
  const target = entry.target.label ?? 'a deleted item';
  const subject = entry.subject?.name ?? FORMER;
  switch (entry.action) {
    case 'document.sharing_changed': {
      const after = (entry.metadata as { after?: { label: string }[] }).after ?? [];
      return `${actor} shared “${target}” with ${after.map((p) => p.label).join(', ')}`;
    }
    case 'group.member_added':
      return `${actor} added ${subject} to ${target}`;
    case 'group.member_removed':
      return `${actor} removed ${subject} from ${target}`;
  }
}

function useAuditLog(action: AuditAction | undefined) {
  // Keys start with the workspace ID so another workspace's cached data never shows up.
  const workspaceId = useWorkspace().workspace.id;
  return useInfiniteQuery({
    queryKey: ['workspace', workspaceId, 'audit-log', action ?? 'all'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      browserApi(auditEndpoints.list, { query: { limit: PAGE_SIZE, cursor: pageParam, action } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

/** For admins and owners: who changed document sharing and group membership, newest first. */
export function AuditLog() {
  const [action, setAction] = useState<AuditAction | undefined>(undefined);
  const log = useAuditLog(action);
  const items = log.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Audit log</CardTitle>
        <CardDescription>
          Changes to who can see documents: sharing and group membership.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Select
          value={action ?? ALL}
          onValueChange={(value) => setAction(value === ALL ? undefined : (value as AuditAction))}
        >
          <SelectTrigger aria-label="Action" className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All changes</SelectItem>
            {auditActionNames.map((name) => (
              <SelectItem key={name} value={name}>
                {actionLabels[name]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {log.error && <ApiErrorAlert error={log.error} capability="audit.view" />}
        {log.isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
        ) : (
          <ul className="divide-y rounded-md border text-sm" aria-label="Audit log">
            {items.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-baseline gap-2 px-3 py-2">
                <Badge variant="outline">{actionLabels[entry.action]}</Badge>
                <span className="flex-1">{describeAudit(entry)}</span>
                <time className="text-xs text-muted-foreground" dateTime={entry.createdAt}>
                  {new Date(entry.createdAt).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
        )}
        {log.hasNextPage && (
          <Button
            variant="outline"
            size="sm"
            disabled={log.isFetchingNextPage}
            onClick={() => void log.fetchNextPage()}
          >
            Load more
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
