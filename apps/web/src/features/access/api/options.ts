import type { AuditAction } from '@evidence/shared';
import { auditEndpoints } from '@evidence/shared';
import { infiniteQueryOptions } from '@tanstack/react-query';
import type { ApiCaller } from '@/lib/api/api-caller';
import { auditKeys } from './keys';

const PAGE_SIZE = 25;

/**
 * The audit log, newest first, 25 a page, optionally one action only. Shared by the Access
 * page's server prefetch (all actions) and `useAuditLog`.
 */
export function auditLogOptions(
  workspaceId: string,
  action: AuditAction | undefined,
  api: ApiCaller,
) {
  return infiniteQueryOptions({
    queryKey: auditKeys(workspaceId).list(action),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(auditEndpoints.list, { query: { limit: PAGE_SIZE, cursor: pageParam, action } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}
