'use client';

import { FileText } from 'lucide-react';
import { PassagePlainText } from '@/components/passage-markdown';
import type { AnswerSource } from '../lib/chat-message';

/** Where in its document a passage is: its section and page(s). */
export function sourceLocation(source: Extract<AnswerSource, { documentTitle: string }>): string {
  const parts: string[] = [];
  if (source.headingPath.length > 0) parts.push(source.headingPath.join(' › '));
  if (source.pageStart !== null) {
    parts.push(
      source.pageEnd !== null && source.pageEnd !== source.pageStart
        ? `pages ${String(source.pageStart)}–${String(source.pageEnd)}`
        : `page ${String(source.pageStart)}`,
    );
  }
  return parts.join(' · ');
}

/** The numbered passages an answer was written from; each opens in the side panel. */
export function SourcesList({
  sources,
  cited,
  onOpen,
}: {
  sources: AnswerSource[];
  /** Numbers the answer cites: listed first, the rest are folded away. */
  cited: ReadonlySet<number>;
  onOpen: (n: number) => void;
}) {
  if (sources.length === 0) return null;
  const citedSources = sources.filter((s) => cited.has(s.n));
  const others = sources.filter((s) => !cited.has(s.n));
  return (
    <div className="space-y-2">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Sources</h3>
      <ol className="grid gap-2 sm:grid-cols-2">
        {citedSources.map((source) => (
          <SourceCard key={source.n} source={source} onOpen={onOpen} />
        ))}
      </ol>
      {others.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            {others.length} more {others.length === 1 ? 'passage' : 'passages'} searched but not
            cited
          </summary>
          <ol className="mt-2 grid gap-2 sm:grid-cols-2">
            {others.map((source) => (
              <SourceCard key={source.n} source={source} onOpen={onOpen} />
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

function SourceCard({ source, onOpen }: { source: AnswerSource; onOpen: (n: number) => void }) {
  if (source.available === false) {
    return (
      <li className="flex gap-2 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
        <span className="font-medium tabular-nums">{source.n}</span>
        No longer available to you
      </li>
    );
  }
  const location = sourceLocation(source);
  return (
    // min-w-0: a grid item is as wide as its content by default, and the truncated lines
    // below don't wrap, so the card would grow past a narrow screen.
    <li className="min-w-0">
      <button
        type="button"
        onClick={() => onOpen(source.n)}
        className="flex h-full w-full gap-2 rounded-md border p-3 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span className="font-medium tabular-nums">{source.n}</span>
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex items-center gap-1.5 font-medium">
            <FileText className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{source.documentTitle}</span>
          </span>
          {location && (
            <span className="block truncate text-xs text-muted-foreground">{location}</span>
          )}
          <span className="line-clamp-2 text-muted-foreground">
            <PassagePlainText text={source.excerpt} />
          </span>
        </span>
      </button>
    </li>
  );
}
