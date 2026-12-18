import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import { conversationDetailOptions } from '@/features/ask/api/options';
import { AskPage } from '@/features/ask/components/ask-page';
import { isConversationId } from '@/features/ask/lib/conversation-id';
import { serverApi } from '@/lib/api/server-api';
import { getQueryClient } from '@/lib/query-client';
import { getServerSession } from '@/lib/session';

export const metadata = { title: 'Ask' };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ c?: string | string[] }>;
}) {
  const [{ slug }, { c }] = await Promise.all([params, searchParams]);
  const queryClient = getQueryClient();
  const workspace = (await getServerSession())?.activeWorkspace;
  // `?c=` opens a saved conversation: its messages arrive with the HTML. A failed prefetch
  // (deleted, someone else's) isn't sent: the page fetches it again and shows the error.
  if (workspace?.slug === slug && typeof c === 'string' && isConversationId(c)) {
    await queryClient
      .query(conversationDetailOptions(workspace.id, c, serverApi))
      .catch(() => undefined);
  }
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <AskPage />
    </HydrationBoundary>
  );
}
