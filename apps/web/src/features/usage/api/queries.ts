'use client';

import { usageEndpoints } from '@evidence/shared';
import { useQuery } from '@tanstack/react-query';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { browserApi } from '@/lib/api/browser-api';
import { usageKeys } from './keys';

export function useUsageReport(month: string | undefined) {
  return useQuery({
    queryKey: usageKeys(useWorkspace().workspace.id).report(month),
    queryFn: () => browserApi(usageEndpoints.report, { query: { month } }),
  });
}

export function useMyUsage() {
  return useQuery({
    queryKey: usageKeys(useWorkspace().workspace.id).mine,
    queryFn: () => browserApi(usageEndpoints.mine, {}),
  });
}
