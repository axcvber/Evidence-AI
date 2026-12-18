import { HydrationBoundary } from '@tanstack/react-query';
import { evalCaseListOptions, evalSetListOptions } from '@/features/evals/api/options';
import { SetCasesPage } from '@/features/evals/components/set/set-cases-page';
import { serverApi } from '@/lib/api/server-api';
import { prefetchWorkspaceQueries } from '@/lib/prefetch';

export const metadata = { title: 'Eval set' };

export default async function Page({
  params,
}: {
  params: Promise<{ slug: string; setId: string }>;
}) {
  const { slug, setId } = await params;
  // The sets (for this one's name and counts) and its first page of cases, every type. Both are
  // awaited even if one fails, so neither is sent half-finished.
  const state = await prefetchWorkspaceQueries(slug, (queryClient, workspaceId) =>
    Promise.allSettled([
      queryClient.query(evalSetListOptions(workspaceId, serverApi)),
      queryClient.infiniteQuery(evalCaseListOptions(workspaceId, setId, undefined, serverApi)),
    ]),
  );
  return (
    <HydrationBoundary state={state}>
      <SetCasesPage setId={setId} />
    </HydrationBoundary>
  );
}
