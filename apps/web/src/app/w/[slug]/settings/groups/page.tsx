import { HydrationBoundary } from '@tanstack/react-query';
import { groupListOptions } from '@/features/groups/api/options';
import { GroupsPage } from '@/features/groups/components/groups-page';
import { serverApi } from '@/lib/api/server-api';
import { prefetchWorkspaceQueries } from '@/lib/prefetch';

export const metadata = { title: 'Groups' };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const state = await prefetchWorkspaceQueries(slug, (queryClient, workspaceId) =>
    queryClient.infiniteQuery(groupListOptions(workspaceId, serverApi)),
  );
  return (
    <HydrationBoundary state={state}>
      <GroupsPage />
    </HydrationBoundary>
  );
}
