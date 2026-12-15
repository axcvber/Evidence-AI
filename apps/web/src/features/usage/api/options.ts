import { usageEndpoints } from '@evidence/shared';
import { queryOptions } from '@tanstack/react-query';
import type { ApiCaller } from '@/lib/api/api-caller';
import { usageKeys } from './keys';

/**
 * The usage report for a month (`YYYY-MM`; undefined = the current UTC month). Shared by the
 * Usage page's server prefetch and `useUsageReport`.
 */
export function usageReportOptions(workspaceId: string, month: string | undefined, api: ApiCaller) {
  return queryOptions({
    queryKey: usageKeys(workspaceId).report(month),
    queryFn: () => api(usageEndpoints.report, { query: { month } }),
  });
}
