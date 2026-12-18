import { HydrationBoundary } from '@tanstack/react-query';
import { workspaceMembersOptions } from '@/features/members/api/options';
import { MembersPage } from '@/features/members/components/members-page';
import { prefetchWorkspaceQueries } from '@/lib/prefetch';
import { serverAuthFetchOptions } from '@/lib/server-auth-fetch';

export const metadata = { title: 'Members' };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const state = await prefetchWorkspaceQueries(slug, async (queryClient, workspaceId) =>
    queryClient.query(workspaceMembersOptions(workspaceId, await serverAuthFetchOptions())),
  );
  return (
    <HydrationBoundary state={state}>
      <MembersPage />
    </HydrationBoundary>
  );
}
