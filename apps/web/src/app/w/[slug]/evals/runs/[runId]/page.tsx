import { HydrationBoundary } from '@tanstack/react-query';
import { evalResultListOptions, evalRunOptions } from '@/features/evals/api/options';
import { RunDetailPage } from '@/features/evals/components/run/run-detail-page';
import { isActive } from '@/features/evals/lib/runs';
import { serverApi } from '@/lib/api/server-api';
import { prefetchWorkspaceQueries } from '@/lib/prefetch';

export const metadata = { title: 'Eval run' };

export default async function Page({
  params,
}: {
  params: Promise<{ slug: string; runId: string }>;
}) {
  const { slug, runId } = await params;
  // The run and its first 100 results; the page loads any further pages itself.
  const state = await prefetchWorkspaceQueries(slug, async (queryClient, workspaceId) => {
    const run = await queryClient.query(evalRunOptions(workspaceId, runId, serverApi));
    await queryClient.infiniteQuery(
      evalResultListOptions(workspaceId, runId, isActive(run), serverApi),
    );
  });
  return (
    <HydrationBoundary state={state}>
      <RunDetailPage runId={runId} />
    </HydrationBoundary>
  );
}
