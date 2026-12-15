'use client';

import type { DocumentSummary } from '@evidence/shared';
import { ROUTES } from '@evidence/shared';
import { FileText } from 'lucide-react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { fileType, formatSize } from '../../lib/document-format';
import {
  AclPendingBadge,
  DeleteDocumentButton,
  IndexingProgress,
  RetryButton,
  StatusBadge,
  VersionNote,
} from '../status/document-status';

/** One document in the list: title, status, details, indexing progress and its actions. */
export function DocumentCard({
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
