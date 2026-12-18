'use client';

import type { DocumentStatus } from '@evidence/shared';
import { useState } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Can } from '@/features/workspace/context/workspace-context';
import { useCollections, useDocuments } from '../../api/queries';
import { DocumentCard } from './document-card';
import { ALL, DocumentFilters } from './document-filters';
import { UploadDialog } from '../upload/upload-dialog';

/** Documents: the files shared with you, filtered by collection and status, and uploads. */
export function DocumentsPage() {
  const [collectionId, setCollectionId] = useState(ALL);
  const [status, setStatus] = useState<DocumentStatus | typeof ALL>(ALL);
  const collections = useCollections();
  const documents = useDocuments({
    collectionId: collectionId === ALL ? undefined : collectionId,
    status: status === ALL ? undefined : status,
  });

  const collectionItems = collections.data?.items ?? [];
  const names = new Map(collectionItems.map((c) => [c.id, c.name]));
  const items = documents.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = collectionId !== ALL || status !== ALL;

  return (
    <>
      <PageHeader
        title="Documents"
        description="Files your workspace can search and ask about. You see the ones shared with you."
        actions={
          <Can capability="documents.upload">
            <UploadDialog />
          </Can>
        }
      />

      <DocumentFilters
        collections={collectionItems}
        collectionId={collectionId}
        onCollectionChange={setCollectionId}
        status={status}
        onStatusChange={setStatus}
      />

      {documents.error && <ApiErrorAlert error={documents.error} capability="documents.read" />}
      {documents.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {filtered ? 'No documents match these filters.' : 'No documents yet.'}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {items.map((document) => (
            <DocumentCard
              key={document.id}
              document={document}
              collectionName={names.get(document.collectionId)}
            />
          ))}
          {documents.hasNextPage && (
            <Button
              variant="outline"
              className="w-full"
              disabled={documents.isFetchingNextPage}
              onClick={() => void documents.fetchNextPage()}
            >
              Load more
            </Button>
          )}
        </div>
      )}
    </>
  );
}
