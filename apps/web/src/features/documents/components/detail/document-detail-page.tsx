'use client';

import { ROUTES } from '@evidence/shared';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { isApiError } from '@/lib/api/api-error';
import { useDocument } from '../../api/queries';
import { focusIndexFor, readPassageLink, shownVersionId } from '../../lib/passage-link';
import { SharingDialog, sharingSummary } from '../sharing/sharing-dialog';
import {
  AclPendingBadge,
  DeleteDocumentButton,
  IndexingProgress,
  RetryButton,
  StatusBadge,
  VersionNote,
} from '../status/document-status';
import { NewVersionDialog } from '../upload/new-version-dialog';
import { DocumentPassages } from './document-passages';
import { DocumentVersions } from './document-versions';

/**
 * One document: its status and actions, versions, and passages. A search result links here
 * with `?version=…&passage=…` to open at that passage.
 */
export function DocumentDetailPage({ documentId }: { documentId: string }) {
  const { workspace } = useWorkspace();
  const router = useRouter();
  const routes = ROUTES.WORKSPACE(workspace.slug);
  const document = useDocument(documentId);
  // A search result links here with ?version=…&passage=…: open that passage.
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const link = readPassageLink((name) => searchParams.get(name));
  // The version whose passages are shown; null means the current one.
  const [chosenVersionId, setChosenVersionId] = useState<string | null>(link.version);
  const clearFocus = () => router.replace(pathname, { scroll: false });

  const back = (
    <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
      <Link href={routes.DOCUMENTS}>
        <ArrowLeft /> Documents
      </Link>
    </Button>
  );

  if (document.isPending) return <Skeleton className="h-64 w-full" />;
  if (document.error) {
    return (
      <div className="space-y-4">
        {back}
        {isApiError(document.error, 'DOCUMENT_NOT_FOUND') ? (
          <p className="text-sm text-muted-foreground">
            This document doesn&apos;t exist or isn&apos;t shared with you.
          </p>
        ) : (
          <ApiErrorAlert error={document.error} capability="documents.read" />
        )}
      </div>
    );
  }

  const doc = document.data;
  // A version from the link that this document doesn't have is ignored.
  const shownId = shownVersionId(doc, chosenVersionId);
  const focusIndex = focusIndexFor(doc, shownId, link);

  return (
    <div className="space-y-6">
      {back}
      <PageHeader
        title={doc.title}
        description={`${doc.collectionName} · ${sharingSummary(doc.sharing)}`}
        actions={
          <div className="flex items-center gap-2">
            <StatusBadge status={doc.status} />
            <AclPendingBadge document={doc} />
            <RetryButton document={doc} />
            <SharingDialog document={doc} />
            <NewVersionDialog document={doc} />
            <DeleteDocumentButton document={doc} onDeleted={() => router.push(routes.DOCUMENTS)} />
          </div>
        }
      />
      <IndexingProgress document={doc} />
      {doc.status === 'failed' && doc.error && (
        <p className="text-sm text-destructive">{doc.error}</p>
      )}
      <VersionNote document={doc} />
      <DocumentVersions
        document={doc}
        shownId={shownId}
        onShow={(versionId) => {
          setChosenVersionId(versionId);
          if (link.passage !== null) clearFocus();
        }}
      />
      <DocumentPassages
        key={`${shownId ?? ''}:${String(focusIndex)}`}
        document={doc}
        versionId={shownId}
        focusIndex={focusIndex}
        onShowAll={clearFocus}
      />
    </div>
  );
}
