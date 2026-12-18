import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import { collectionListOptions, documentListOptions } from '@/features/documents/api/options';
import { DocumentsPage } from '@/features/documents/components/list/documents-page';
import { serverApi } from '@/lib/api/server-api';
import { getQueryClient } from '@/lib/query-client';
import { getServerSession } from '@/lib/session';

export const metadata = { title: 'Documents' };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const queryClient = getQueryClient();
  const workspace = (await getServerSession())?.activeWorkspace;
  // The unfiltered list's first page and the collections (filter and card labels) arrive with
  // the HTML. Filters are page state, not the URL, so changing them never re-runs this. A failed
  // prefetch isn't sent: the page fetches it again in the browser and shows the error there.
  if (workspace?.slug === slug) {
    await Promise.all([
      queryClient
        .infiniteQuery(
          documentListOptions(
            workspace.id,
            { collectionId: undefined, status: undefined },
            serverApi,
          ),
        )
        .catch(() => undefined),
      queryClient.query(collectionListOptions(workspace.id, serverApi)).catch(() => undefined),
    ]);
  }
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <DocumentsPage />
    </HydrationBoundary>
  );
}
