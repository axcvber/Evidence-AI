import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import { documentChunksOptions, documentDetailOptions } from '@/features/documents/api/options';
import { DocumentDetailPage } from '@/features/documents/components/detail/document-detail-page';
import {
  chunksVersion,
  focusIndexFor,
  readPassageLink,
  shownVersionId,
} from '@/features/documents/lib/passage-link';
import { serverApi } from '@/lib/api/server-api';
import { getQueryClient } from '@/lib/query-client';
import { getServerSession } from '@/lib/session';

export const metadata = { title: 'Document' };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; documentId: string }>;
  searchParams: Promise<{ version?: string | string[]; passage?: string | string[] }>;
}) {
  const [{ slug, documentId }, query] = await Promise.all([params, searchParams]);
  const queryClient = getQueryClient();
  const workspace = (await getServerSession())?.activeWorkspace;
  // The document and the passages the page opens at arrive with the HTML, chosen the way the
  // page chooses them (`passage-link`). A failed prefetch isn't sent: the page fetches it again
  // in the browser and shows the error there.
  if (workspace?.slug === slug) {
    const document = await queryClient
      .query(documentDetailOptions(workspace.id, documentId, serverApi))
      .catch(() => null);
    if (document) {
      const link = readPassageLink((name) => {
        const value = query[name as keyof typeof query];
        return typeof value === 'string' ? value : null;
      });
      const shownId = shownVersionId(document, link.version);
      const shown = document.versions.find((version) => version.id === shownId);
      if (shown?.status === 'ready') {
        await queryClient
          .infiniteQuery(
            documentChunksOptions(
              workspace.id,
              documentId,
              chunksVersion(document, shownId),
              focusIndexFor(document, shownId, link) ?? undefined,
              serverApi,
            ),
          )
          .catch(() => undefined);
      }
    }
  }
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <DocumentDetailPage documentId={documentId} />
    </HydrationBoundary>
  );
}
