import { HydrationBoundary } from '@tanstack/react-query';
import { evalRunListOptions, evalSetListOptions } from '@/features/evals/api/options';
import { EvalsPage } from '@/features/evals/components/overview/evals-page';
import { serverApi } from '@/lib/api/server-api';
import { prefetchWorkspaceQueries } from '@/lib/prefetch';

export const metadata = { title: 'Evals' };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // The sets, and the runs of the first one (the Runs tab opens on it).
  const state = await prefetchWorkspaceQueries(slug, async (queryClient, workspaceId) => {
    const sets = await queryClient.query(evalSetListOptions(workspaceId, serverApi));
    const first = sets.items[0];
    if (first) await queryClient.query(evalRunListOptions(workspaceId, first.id, serverApi));
  });
  return (
    <HydrationBoundary state={state}>
      <EvalsPage />
    </HydrationBoundary>
  );
}
