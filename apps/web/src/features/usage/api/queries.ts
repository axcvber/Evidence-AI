'use client';

import { usageEndpoints } from '@evidence/shared';
import { useQuery } from '@tanstack/react-query';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { browserApi } from '@/lib/api/browser-api';
import { usageKeys } from './keys';
import { usageReportOptions } from './options';

export function useUsageReport(month: string | undefined) {
  return useQuery(usageReportOptions(useWorkspace().workspace.id, month, browserApi));
}

export function useMyUsage() {
  return useQuery({
    queryKey: usageKeys(useWorkspace().workspace.id).mine,
    queryFn: () => browserApi(usageEndpoints.mine, {}),
  });
}
