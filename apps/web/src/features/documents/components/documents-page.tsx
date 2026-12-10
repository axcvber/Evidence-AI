'use client';

import type { Collection, DocumentStatus, DocumentSummary } from '@evidence/shared';
import { documentStatuses, ROUTES } from '@evidence/shared';
import { FileText, Pencil } from 'lucide-react';
import Link from 'next/link';
import { useState, type SubmitEvent } from 'react';
import { toast } from 'sonner';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { ConfirmButton } from '@/components/confirm-button';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  DeleteDocumentButton,
  IndexingProgress,
  RetryButton,
  AclPendingBadge,
  StatusBadge,
  VersionNote,
} from '@/features/documents/components/document-status';
import {
  useCollections,
  useDeleteCollection,
  useDocuments,
  useRenameCollection,
} from '@/features/documents/api/queries';
import { UploadDialog } from '@/features/documents/components/upload-dialog';
import { Can, useWorkspace } from '@/features/workspace/context/workspace-context';
import { formText } from '@/lib/form-data';

const ALL = 'all';

function fileType(fileName: string): string {
  return /\.([A-Za-z0-9]+)$/.exec(fileName)?.[1]?.toUpperCase() ?? '';
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function DocumentCard({
  document,
  collectionName,
}: {
  document: DocumentSummary;
  collectionName: string | undefined;
}) {
  const { workspace } = useWorkspace();
  return (
    <Card>
      <CardContent className="flex items-start gap-4">
        <FileText className="mt-1 size-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 space-y-2">
          <Link
            href={ROUTES.WORKSPACE(workspace.slug).DOCUMENT(document.id)}
            className="block truncate font-medium hover:underline"
          >
            {document.title}
          </Link>
          {/* Status first, then the details: the same place at every width. */}
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={document.status} />
            <AclPendingBadge document={document} />
            <span className="text-xs text-muted-foreground">
              {[collectionName, fileType(document.fileName), formatSize(document.sizeBytes)]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
          <IndexingProgress document={document} />
          {document.status === 'failed' && document.error && (
            <p className="text-sm text-destructive">{document.error}</p>
          )}
          <VersionNote document={document} />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <RetryButton document={document} />
          <DeleteDocumentButton document={document} />
        </div>
      </CardContent>
    </Card>
  );
}

/** Rename or delete the selected collection (editors and above). */
function CollectionActions({
  collection,
  onDeleted,
}: {
  collection: Collection;
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rename = useRenameCollection();
  const remove = useDeleteCollection();

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = formText(new FormData(event.currentTarget), 'name');
    rename.mutate(
      { collectionId: collection.id, name },
      {
        onSuccess: () => {
          toast.success('Collection renamed');
          setOpen(false);
        },
      },
    );
  }

  return (
    <Can capability="documents.upload">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="ghost" size="sm">
            <Pencil /> Edit collection
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit “{collection.name}”</DialogTitle>
          </DialogHeader>
          <form id="rename-collection" onSubmit={onSubmit} className="space-y-2">
            <Label htmlFor="collection-name">Name</Label>
            <Input
              id="collection-name"
              name="name"
              defaultValue={collection.name}
              maxLength={80}
              required
            />
          </form>
          {rename.error && <ApiErrorAlert error={rename.error} capability="documents.upload" />}
          <DialogFooter className="sm:justify-between">
            <ConfirmButton
              variant="destructive"
              title={`Delete “${collection.name}”?`}
              description="Only an empty collection can be deleted."
              confirmLabel="Delete collection"
              onConfirm={async () => {
                try {
                  await remove.mutateAsync(collection.id);
                  toast.success('Collection deleted');
                  setOpen(false);
                  onDeleted();
                  return true;
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : 'Could not delete');
                  return false;
                }
              }}
            >
              Delete
            </ConfirmButton>
            <Button type="submit" form="rename-collection" disabled={rename.isPending}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Can>
  );
}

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
  const selected = collectionItems.find((c) => c.id === collectionId);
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

      <div className="flex flex-wrap items-center gap-2">
        <Select value={collectionId} onValueChange={setCollectionId}>
          <SelectTrigger className="w-56" aria-label="Collection">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All collections</SelectItem>
            {collectionItems.map((collection) => (
              <SelectItem key={collection.id} value={collection.id}>
                {collection.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(value) => setStatus(value as DocumentStatus)}>
          <SelectTrigger className="w-40" aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any status</SelectItem>
            {documentStatuses.map((value) => (
              <SelectItem key={value} value={value} className="capitalize">
                {value}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {selected && (
          <CollectionActions collection={selected} onDeleted={() => setCollectionId(ALL)} />
        )}
      </div>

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
