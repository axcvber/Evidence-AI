import { Suspense } from 'react';
import { DocumentDetailPage } from '@/features/documents/components/document-detail-page';

export const metadata = { title: 'Document' };

export default async function Page({ params }: { params: Promise<{ documentId: string }> }) {
  const { documentId } = await params;
  // The page reads ?version=…&passage=… (useSearchParams).
  return (
    <Suspense>
      <DocumentDetailPage documentId={documentId} />
    </Suspense>
  );
}
