import { can } from '@evidence/shared';
import { HydrationBoundary } from '@tanstack/react-query';
import { usageReportOptions } from '@/features/usage/api/options';
import { UsagePage } from '@/features/usage/components/usage-page';
import { serverApi } from '@/lib/api/server-api';
import { prefetchWorkspaceQueries } from '@/lib/prefetch';

export const metadata = { title: 'Usage' };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ month?: string | string[] }>;
}) {
  const { slug } = await params;
  // The page reads ?month= the same way (useSearchParams().get: the first value).
  const raw = (await searchParams).month;
  const month = Array.isArray(raw) ? raw[0] : raw;
  // The report is for admins and owners only.
  const state = await prefetchWorkspaceQueries(slug, async (queryClient, workspaceId, role) => {
    if (can(role, 'usage.view')) {
      await queryClient.query(usageReportOptions(workspaceId, month, serverApi));
    }
  });
  return (
    <HydrationBoundary state={state}>
      <UsagePage />
    </HydrationBoundary>
  );
}
