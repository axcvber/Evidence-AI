import { HydrationBoundary } from '@tanstack/react-query';
import { evalComparisonOptions } from '@/features/evals/api/options';
import { ComparePage } from '@/features/evals/components/compare/compare-page';
import { serverApi } from '@/lib/api/server-api';
import { prefetchWorkspaceQueries } from '@/lib/prefetch';

export const metadata = { title: 'Compare eval runs' };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ base?: string | string[]; target?: string | string[] }>;
}) {
  const [{ slug }, { base, target }] = await Promise.all([params, searchParams]);
  const state = await prefetchWorkspaceQueries(slug, async (queryClient, workspaceId) => {
    if (typeof base !== 'string' || typeof target !== 'string') return;
    await queryClient.query(evalComparisonOptions(workspaceId, base, target, serverApi));
  });
  return (
    <HydrationBoundary state={state}>
      <ComparePage />
    </HydrationBoundary>
  );
}
