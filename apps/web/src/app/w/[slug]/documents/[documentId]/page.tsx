import { DocumentDetailPage } from '@/features/documents/document-detail-page';

export const metadata = { title: 'Document' };

export default async function Page({ params }: { params: Promise<{ documentId: string }> }) {
  const { documentId } = await params;
  return <DocumentDetailPage documentId={documentId} />;
}
