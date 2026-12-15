'use client';

import type { DocumentStatus, DocumentSummary } from '@evidence/shared';
import { RotateCcw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/confirm-button';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useDeleteDocument, useRetryDocument } from '@/features/documents/api/queries';
import { Can } from '@/features/workspace/context/workspace-context';

const statusLabels: Record<DocumentStatus, string> = {
  queued: 'Queued',
  parsing: 'Parsing',
  embedding: 'Embedding',
  ready: 'Ready',
  failed: 'Failed',
};

const stageLabels = {
  parsing: 'Reading the file',
  chunking: 'Splitting into passages',
  embedding: 'Embedding',
  writing: 'Saving',
} as const;

export function StatusBadge({ status }: { status: DocumentStatus }) {
  const variant =
    status === 'ready' ? 'secondary' : status === 'failed' ? 'destructive' : 'outline';
  return <Badge variant={variant}>{statusLabels[status]}</Badge>;
}

/** Shown while a sharing change is being applied: the document is left out of search. */
export function AclPendingBadge({ document }: { document: Pick<DocumentSummary, 'aclPending'> }) {
  if (!document.aclPending) return null;
  return (
    <Badge variant="outline" title="Left out of search until the new sharing is applied">
      Updating access…
    </Badge>
  );
}

/** The worker's stage and a bar while a document is being indexed. */
export function IndexingProgress({ document }: { document: DocumentSummary }) {
  if (document.status === 'ready' || document.status === 'failed') return null;
  const percent = document.progress?.percent ?? 0;
  const label = document.progress
    ? `${stageLabels[document.progress.stage]} · ${String(percent)}%`
    : 'Waiting for a worker';
  return (
    <div className="space-y-1" aria-label={`Indexing progress: ${label}`}>
      <div className="h-1.5 overflow-hidden rounded bg-muted">
        <div
          className="h-full bg-primary transition-all"
          style={{ width: `${String(percent)}%` }}
        />
      </div>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

/**
 * When the latest version isn't the one search uses: a newer one is being indexed, or failed
 * while an older one is still searchable.
 */
export function VersionNote({
  document,
}: {
  document: Pick<DocumentSummary, 'status' | 'version' | 'currentVersion'>;
}) {
  const { version, currentVersion } = document;
  if (currentVersion === null || currentVersion === version || document.status === 'ready') {
    return null;
  }
  const state = document.status === 'failed' ? 'failed' : 'is being indexed';
  const uses = document.status === 'failed' ? 'still uses' : 'uses';
  return (
    <p className="text-xs text-muted-foreground">
      Version {version} {state} · search {uses} version {currentVersion}
    </p>
  );
}

export function RetryButton({ document }: { document: DocumentSummary }) {
  const retry = useRetryDocument();
  if (document.status !== 'failed') return null;
  return (
    <Can capability="documents.upload">
      <Button
        size="sm"
        variant="outline"
        disabled={retry.isPending}
        onClick={() => {
          retry.mutate(document.id, {
            onSuccess: () => toast.success(`"${document.title}" queued again`),
            onError: (error) => toast.error(error.message),
          });
        }}
      >
        <RotateCcw /> Retry
      </Button>
    </Can>
  );
}

export function DeleteDocumentButton({
  document,
  onDeleted,
}: {
  document: Pick<DocumentSummary, 'id' | 'title'>;
  onDeleted?: () => void;
}) {
  const remove = useDeleteDocument();
  return (
    <Can capability="documents.delete">
      <ConfirmButton
        variant="ghost"
        title={`Delete "${document.title}"?`}
        description="The document, all its versions and its files are deleted. It disappears from search and answers."
        confirmLabel="Delete"
        onConfirm={async () => {
          try {
            await remove.mutateAsync(document.id);
            toast.success(`"${document.title}" deleted`);
            onDeleted?.();
            return true;
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Could not delete');
            return false;
          }
        }}
      >
        <Trash2 />
        <span className="sr-only">Delete {document.title}</span>
      </ConfirmButton>
    </Can>
  );
}
