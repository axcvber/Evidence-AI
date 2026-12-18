import 'server-only';

import type { WorkspaceRole } from '@evidence/shared';
import { dehydrate, type DehydratedState, type QueryClient } from '@tanstack/react-query';
import { getQueryClient } from '@/lib/query-client';
import { getServerSession } from '@/lib/session';

/**
 * Runs a page's server prefetch for the URL's workspace and returns the state to pass to
 * `HydrationBoundary`. Nothing is fetched when that workspace isn't the active one (the layout
 * shows its own screen). `role` is the visitor's, for pages that prefetch admin-only data
 * (`can(role, …)`), so a viewer's page doesn't make a call bound to be refused. A query that fails isn't sent: the page fetches it again in the
 * browser and shows the error there; whatever succeeded before it is still sent.
 */
export async function prefetchWorkspaceQueries(
  slug: string,
  prefetch: (
    queryClient: QueryClient,
    workspaceId: string,
    role: WorkspaceRole,
  ) => Promise<unknown>,
): Promise<DehydratedState> {
  const queryClient = getQueryClient();
  const workspace = (await getServerSession())?.activeWorkspace;
  if (workspace?.slug === slug)
    await prefetch(queryClient, workspace.id, workspace.role).catch(() => undefined);
  return dehydrate(queryClient);
}
