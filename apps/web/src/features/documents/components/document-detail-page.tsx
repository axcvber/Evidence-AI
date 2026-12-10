'use client';

import type { DocumentChunk, DocumentDetail } from '@evidence/shared';
import { ROUTES, uploadFileType } from '@evidence/shared';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { PassageText } from '@/components/passage-markdown';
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
  AclPendingBadge,
  DeleteDocumentButton,
  IndexingProgress,
  RetryButton,
  StatusBadge,
  VersionNote,
} from '@/features/documents/components/document-status';
import { NewVersionDialog } from '@/features/documents/components/new-version-dialog';
import { useDocument, useDocumentChunks } from '@/features/documents/api/queries';
import { SharingDialog, sharingSummary } from '@/features/documents/components/sharing-dialog';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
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

function ChunkItem({
  chunk,
  markdown,
  focused = false,
}: {
  chunk: DocumentChunk;
  markdown: boolean;
  focused?: boolean;
}) {
  // The passage a search result points to opens in full.
  const [expanded, setExpanded] = useState(focused);
  const long = chunk.text.length > PREVIEW_CHARS;
  const item = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focused) item.current?.scrollIntoView({ block: 'center' });
  }, [focused]);
  return (
    <li
      ref={item}
      aria-current={focused ? 'true' : undefined}
      className={
        focused
          ? 'space-y-1 rounded-md border-b bg-highlight/30 px-2 py-3 ring-2 ring-warning/50 last:border-0'
          : 'space-y-1 border-b py-3 last:border-0'
      }
    >
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="font-mono">#{chunk.index + 1}</span>
        {chunk.headingPath.length > 0 && <span>{chunk.headingPath.join(' › ')}</span>}
        {pages(chunk) && <span>{pages(chunk)}</span>}
        <span>{chunk.tokenCount} tokens</span>
      </div>
      <PassageText
        className="text-sm"
        markdown={markdown}
        text={expanded || !long ? chunk.text : `${chunk.text.slice(0, PREVIEW_CHARS)}…`}
      />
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

function Chunks({
  document,
  versionId,
  focusIndex,
  onShowAll,
}: {
  document: DocumentDetail;
  versionId: string | null;
  /** A passage to start at and highlight (from a search result). */
  focusIndex: number | null;
  onShowAll: () => void;
}) {
  const shown = document.versions.find((version) => version.id === versionId);
  const markdown = shown ? uploadFileType(shown.fileName, shown.mimeType) === 'md' : false;
  const isCurrent = versionId !== null && versionId === document.currentVersionId;
  const chunks = useDocumentChunks(
    document.id,
    isCurrent ? undefined : (versionId ?? undefined),
    shown?.status === 'ready',
    focusIndex ?? undefined,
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
            {focusIndex !== null && focusIndex > 0 && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                Showing from passage #{focusIndex + 1}.
                <button type="button" className="underline" onClick={onShowAll}>
                  Show from the start
                </button>
              </p>
            )}
            <ol>
              {items.map((chunk) => (
                <ChunkItem
                  key={chunk.id}
                  chunk={chunk}
                  markdown={markdown}
                  focused={chunk.index === focusIndex}
                />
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
  // A search result links here with ?version=…&passage=…: open that passage.
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const passage = /^\d+$/.test(searchParams.get('passage') ?? '')
    ? Number(searchParams.get('passage'))
    : null;
  const focusVersion = passage === null ? null : searchParams.get('version');
  // The version whose passages are shown; null means the current one.
  const [shownVersionId, setShownVersionId] = useState<string | null>(focusVersion);
  const clearFocus = () => router.replace(pathname, { scroll: false });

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
  // A version from the link that this document doesn't have is ignored.
  const known = doc.versions.some((version) => version.id === shownVersionId);
  const shownId = (known ? shownVersionId : null) ?? doc.currentVersionId;
  const focusIndex =
    passage !== null && shownId === (focusVersion ?? doc.currentVersionId) ? passage : null;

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
      <Versions
        document={doc}
        shownId={shownId}
        onShow={(versionId) => {
          setShownVersionId(versionId);
          if (passage !== null) clearFocus();
        }}
      />
      <Chunks
        key={`${shownId ?? ''}:${String(focusIndex)}`}
        document={doc}
        versionId={shownId}
        focusIndex={focusIndex}
        onShowAll={clearFocus}
      />
    </div>
  );
}
