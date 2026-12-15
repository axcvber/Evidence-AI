'use client';

import type { SearchCandidate } from '@evidence/shared';
import { ROUTES, withQuery } from '@evidence/shared';
import { FileText } from 'lucide-react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { daysAgo } from '@/lib/time';
import { plainSnippet } from '../lib/plain-snippet';
import { fileTypeOf, pageRange } from '../lib/result-details';
import { MatchHint } from './match-hint';
import { Snippet } from './snippet';

/** One passage found: its document (linking to the passage), where it is, and the snippet. */
export function ResultCard({
  result,
  collectionName,
}: {
  result: SearchCandidate;
  collectionName: string | undefined;
}) {
  const { workspace } = useWorkspace();
  const href = withQuery(ROUTES.WORKSPACE(workspace.slug).DOCUMENT(result.documentId), {
    version: result.versionId,
    passage: String(result.chunkIndex),
  });
  const details = [
    collectionName,
    fileTypeOf(result.fileName),
    `updated ${daysAgo(result.updatedAt)}`,
    pageRange(result),
  ].filter(Boolean);
  return (
    <Card data-testid="search-result">
      <CardContent className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <Link href={href} className="font-medium hover:underline">
            {result.documentTitle}
          </Link>
          <MatchHint result={result} />
        </div>
        <p className="text-xs text-muted-foreground">{details.join(' · ')}</p>
        {result.headingPath.length > 0 && (
          <p className="text-xs text-muted-foreground">{result.headingPath.join(' › ')}</p>
        )}
        <Snippet
          {...(/\.(md|markdown)$/i.test(result.fileName)
            ? plainSnippet(result.snippet, result.highlights)
            : { text: result.snippet, highlights: result.highlights })}
        />
      </CardContent>
    </Card>
  );
}
