import type { AuditAction } from '@evidence/shared';

/** Query keys start with the workspace ID so another workspace's cached data never shows up. */
export function auditKeys(workspaceId: string) {
  return {
    list: (action: AuditAction | undefined) =>
      ['workspace', workspaceId, 'audit-log', action ?? 'all'] as const,
  };
}
