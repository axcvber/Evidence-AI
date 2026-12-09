'use client';

import { usageEndpoints } from '@evidence/shared';
import { useQuery } from '@tanstack/react-query';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { browserApi } from '@/lib/api/browser-api';

/** Every usage query of a workspace starts with this key (invalidated after each answer). */
export function useUsageKey() {
  return ['workspace', useWorkspace().workspace.id, 'usage'] as const;
}

export function useUsageReport(month: string | undefined) {
  const key = useUsageKey();
  return useQuery({
    queryKey: [...key, 'report', month ?? 'current'],
    queryFn: () => browserApi(usageEndpoints.report, { query: { month } }),
  });
}

export function useMyUsage() {
  const key = useUsageKey();
  return useQuery({
    queryKey: [...key, 'mine'],
    queryFn: () => browserApi(usageEndpoints.mine, {}),
  });
}
