'use client';

import type { DocumentChunk, DocumentDetail } from '@evidence/shared';
import { ROUTES } from '@evidence/shared';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  DeleteDocumentButton,
  IndexingProgress,
  RetryButton,
  StatusBadge,
  VersionNote,
} from '@/features/documents/document-status';
import { NewVersionDialog } from '@/features/documents/new-version-dialog';
import { useDocument, useDocumentChunks } from '@/features/documents/queries';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { isApiError } from '@/lib/api/api-error';

const PREVIEW_CHARS = 280;

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function pages(chunk: DocumentChunk): string | null {
  if (chunk.pageStart === null) return null;
  return chunk.pageEnd !== null && chunk.pageEnd !== chunk.pageStart
    ? `pp. ${String(chunk.pageStart)}–${String(chunk.pageEnd)}`
    : `p. ${String(chunk.pageStart)}`;
}

function ChunkItem({ chunk }: { chunk: DocumentChunk }) {
  const [expanded, setExpanded] = useState(false);
  const long = chunk.text.length > PREVIEW_CHARS;
  return (
    <li className="space-y-1 border-b py-3 last:border-0">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="font-mono">#{chunk.index + 1}</span>
        {chunk.headingPath.length > 0 && <span>{chunk.headingPath.join(' › ')}</span>}
        {pages(chunk) && <span>{pages(chunk)}</span>}
        <span>{chunk.tokenCount} tokens</span>
      </div>
      <p className="text-sm whitespace-pre-wrap">
        {expanded || !long ? chunk.text : `${chunk.text.slice(0, PREVIEW_CHARS)}…`}
      </p>
      {long && (
        <button
          type="button"
          className="text-xs underline"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? 'Show less' : 'Show all'}
        </button>
      )}
    </li>
  );
}

function Chunks({ document, versionId }: { document: DocumentDetail; versionId: string | null }) {
  const shown = document.versions.find((version) => version.id === versionId);
  const isCurrent = versionId !== null && versionId === document.currentVersionId;
  const chunks = useDocumentChunks(
    document.id,
    isCurrent ? undefined : (versionId ?? undefined),
    shown?.status === 'ready',
  );
  const items = chunks.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Passages{shown ? ` · v${String(shown.version)}` : ''}</CardTitle>
        <CardDescription>
          {!shown || isCurrent
            ? 'What search and answers use: the current version, split into passages.'
            : "An earlier version, kept for the record. Search and answers don't use it."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {shown?.status !== 'ready' ? (
          <p className="text-sm text-muted-foreground">
            No version is ready yet. Passages appear once indexing finishes.
          </p>
        ) : chunks.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <>
            {chunks.error && <ApiErrorAlert error={chunks.error} capability="documents.read" />}
            <ol>
              {items.map((chunk) => (
                <ChunkItem key={chunk.id} chunk={chunk} />
              ))}
            </ol>
            {chunks.hasNextPage && (
              <Button
                variant="outline"
                className="mt-2 w-full"
                disabled={chunks.isFetchingNextPage}
                onClick={() => void chunks.fetchNextPage()}
              >
                Load more
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Versions({
  document,
  shownId,
  onShow,
}: {
  document: DocumentDetail;
  shownId: string | null;
  onShow: (versionId: string) => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Versions</CardTitle>
        <CardDescription>
          Search uses the current version. Earlier ones are kept with their passages.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Version</TableHead>
              <TableHead>File</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Uploaded</TableHead>
              <TableHead>
                <span className="sr-only">Passages</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {document.versions.map((version) => (
              <TableRow key={version.id}>
                <TableCell>
                  v{version.version}
                  {version.id === document.currentVersionId && (
                    <Badge variant="secondary" className="ml-2">
                      Current
                    </Badge>
                  )}
                </TableCell>
                <TableCell className="max-w-56 truncate">{version.fileName}</TableCell>
                <TableCell>
                  <StatusBadge status={version.status} />
                  {version.error && (
                    <p className="mt-1 text-xs text-destructive">{version.error}</p>
                  )}
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {formatDate(version.createdAt)}
                  {version.uploadedBy && ` · ${version.uploadedBy}`}
                </TableCell>
                <TableCell className="text-right">
                  {version.status === 'ready' && (
                    <Button
                      size="sm"
                      variant={version.id === shownId ? 'secondary' : 'ghost'}
                      aria-pressed={version.id === shownId}
                      aria-label={`Show passages of v${String(version.version)}`}
                      onClick={() => onShow(version.id)}
                    >
                      Passages
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function DocumentDetailPage({ documentId }: { documentId: string }) {
  const { workspace } = useWorkspace();
  const router = useRouter();
  const routes = ROUTES.WORKSPACE(workspace.slug);
  const document = useDocument(documentId);
  // The version whose passages are shown; null means the current one.
  const [shownVersionId, setShownVersionId] = useState<string | null>(null);

  const back = (
    <Link href={routes.DOCUMENTS} className="inline-flex items-center gap-1 text-sm underline">
      <ArrowLeft className="size-4" /> Documents
    </Link>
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
  const shownId = shownVersionId ?? doc.currentVersionId;
  const sharing =
    doc.sharing.type === 'workspace'
      ? 'Everyone in the workspace'
      : `Groups: ${doc.sharing.groups.map((group) => group.name).join(', ')}`;

  return (
    <div className="space-y-6">
      {back}
      <PageHeader
        title={doc.title}
        description={`${doc.collectionName} · ${sharing}`}
        actions={
          <div className="flex items-center gap-2">
            <StatusBadge status={doc.status} />
            <RetryButton document={doc} />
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
      <Versions document={doc} shownId={shownId} onShow={setShownVersionId} />
      <Chunks key={shownId} document={doc} versionId={shownId} />
    </div>
  );
}
