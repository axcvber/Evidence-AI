'use client';

import type { DocumentDetail } from '@evidence/shared';
import { uploadFileType } from '@evidence/shared';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useDocumentChunks } from '../../api/queries';
import { chunksVersion } from '../../lib/passage-link';
import { PassageItem } from './passage-item';

/** The passages of the shown version, from a linked passage when there is one, with Load more. */
export function DocumentPassages({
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
  const isCurrent = chunksVersion(document, versionId) === undefined;
  const chunks = useDocumentChunks(
    document.id,
    chunksVersion(document, versionId),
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
                <PassageItem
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
