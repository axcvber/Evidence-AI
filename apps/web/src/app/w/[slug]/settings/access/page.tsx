import { can } from '@evidence/shared';
import { HydrationBoundary } from '@tanstack/react-query';
import { auditLogOptions } from '@/features/access/api/options';
import { AccessPage } from '@/features/access/components/access-page';
import { serverApi } from '@/lib/api/server-api';
import { prefetchWorkspaceQueries } from '@/lib/prefetch';

export const metadata = { title: 'Access' };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // The audit log (all actions) is shown to admins and owners only.
  const state = await prefetchWorkspaceQueries(slug, async (queryClient, workspaceId, role) => {
    if (can(role, 'audit.view')) {
      await queryClient.infiniteQuery(auditLogOptions(workspaceId, undefined, serverApi));
    }
  });
  return (
    <HydrationBoundary state={state}>
      <AccessPage />
    </HydrationBoundary>
  );
}
