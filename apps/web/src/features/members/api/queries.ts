'use client';

import { useQuery } from '@tanstack/react-query';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { workspaceMembersOptions } from './options';

/** The active workspace's members and invitations; the Members page prefetches it. */
export function useWorkspaceMembers() {
  return useQuery(workspaceMembersOptions(useWorkspace().workspace.id));
}
