import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import { conversationListOptions } from '@/features/ask/api/options';
import { HistoryPage } from '@/features/history/components/history-page';
import { serverApi } from '@/lib/api/server-api';
import { getQueryClient } from '@/lib/query-client';
import { getServerSession } from '@/lib/session';

export const metadata = { title: 'History' };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const [{ slug }, { q }] = await Promise.all([params, searchParams]);
  const queryClient = getQueryClient();
  const workspace = (await getServerSession())?.activeWorkspace;
  // The first page arrives with the HTML. A failed prefetch isn't sent: the page fetches it
  // again in the browser and shows the error there.
  if (workspace?.slug === slug) {
    const search = (typeof q === 'string' ? q : '').trim();
    await queryClient
      .infiniteQuery(conversationListOptions(workspace.id, search, serverApi))
      .catch(() => undefined);
  }
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <HistoryPage />
    </HydrationBoundary>
  );
}
