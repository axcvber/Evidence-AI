'use client';

import type { ChatSource } from '@evidence/shared';
import { ROUTES, uploadFileType, withQuery } from '@evidence/shared';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { PassageText } from '@/components/passage-markdown';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { useLastValue } from '@/hooks/use-last-value';
import { useDocument, useDocumentChunks } from '@/features/documents/api/queries';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { cn } from '@/lib/utils';
import { sourceLocation } from './sources-list';

/** Passages shown around the cited one, for context. */
const CONTEXT = 1;

/**
 * The cited passage in its document, with the passages around it, highlighted. Read through
 * the document's chunks endpoint, so access is checked again: a document unshared since the
 * answer can't be opened.
 */
export function SourcePanel({
  source,
  onClose,
}: {
  source: ChatSource | null;
  onClose: () => void;
}) {
  // The last source stays in the panel while it slides out.
  const shown = useLastValue(source);
  return (
    <Sheet open={source !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
      >
        {shown && <SourceDetail source={shown} />}
      </SheetContent>
    </Sheet>
  );
}

function SourceDetail({ source }: { source: ChatSource }) {
  const { workspace } = useWorkspace();
  const fromIndex = Math.max(0, source.chunkIndex - CONTEXT);
  const chunks = useDocumentChunks(source.documentId, source.versionId, true, fromIndex);
  // Which version file the passage comes from tells whether its text is Markdown.
  const detail = useDocument(source.documentId);
  const version = detail.data?.versions.find((v) => v.id === source.versionId);
  const markdown = version ? uploadFileType(version.fileName, version.mimeType) === 'md' : false;
  const passages = (
    detail.isPending ? [] : (chunks.data?.pages.flatMap((page) => page.items) ?? [])
  ).filter((chunk) => chunk.index <= source.chunkIndex + CONTEXT);
  const cited = useRef<HTMLDivElement>(null);
  const loaded = passages.length > 0;
  useEffect(() => {
    if (loaded) cited.current?.scrollIntoView({ block: 'start' });
  }, [loaded]);

  const location = sourceLocation(source);
  const documentHref = withQuery(ROUTES.WORKSPACE(workspace.slug).DOCUMENT(source.documentId), {
    version: source.versionId,
    passage: String(source.chunkIndex),
  });

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle className="pr-8">
          <span className="mr-2 text-muted-foreground tabular-nums">[{source.n}]</span>
          {source.documentTitle}
        </SheetTitle>
        <SheetDescription>{location || 'Cited passage'}</SheetDescription>
        <div className="mt-2">
          <Button asChild variant="outline" size="sm">
            <Link href={documentHref}>
              <ExternalLink />
              Open document
            </Link>
          </Button>
        </div>
      </SheetHeader>
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {(chunks.isPending || detail.isPending) && <Skeleton className="h-40 w-full" />}
        {chunks.error && <ApiErrorAlert error={chunks.error} capability="documents.read" />}
        {passages.map((chunk) => {
          const isCited = chunk.index === source.chunkIndex;
          return (
            <div
              key={chunk.id}
              ref={isCited ? cited : undefined}
              data-cited={isCited || undefined}
              className={cn(
                'rounded-md border p-3 text-sm leading-6',
                isCited ? 'border-warning/50 bg-highlight/40 shadow-sm' : 'text-muted-foreground',
              )}
            >
              {chunk.headingPath.length > 0 && (
                <p className="mb-1 text-xs font-medium text-muted-foreground">
                  {chunk.headingPath.join(' › ')}
                  {chunk.pageStart !== null && ` · page ${String(chunk.pageStart)}`}
                </p>
              )}
              <PassageText
                text={chunk.text}
                markdown={markdown}
                className={isCited ? 'text-foreground' : undefined}
              />
            </div>
          );
        })}
      </div>
    </>
  );
}
