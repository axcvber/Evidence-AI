'use client';

import type { AuditAction } from '@evidence/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { browserApi } from '@/lib/api/browser-api';
import { auditLogOptions } from './options';

export function useAuditLog(action: AuditAction | undefined) {
  return useInfiniteQuery(auditLogOptions(useWorkspace().workspace.id, action, browserApi));
}
