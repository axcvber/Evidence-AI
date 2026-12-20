'use client';

import type { DocumentChunk } from '@evidence/shared';
import { useEffect, useRef, useState } from 'react';
import { PassageText } from '@/components/passage-markdown';

const PREVIEW_CHARS = 280;

/** The pages a passage spans in a PDF ("p. 4", "pp. 4–5"); null when it has none. */
function pages(chunk: DocumentChunk): string | null {
  if (chunk.pageStart === null) return null;
  return chunk.pageEnd !== null && chunk.pageEnd !== chunk.pageStart
    ? `pp. ${String(chunk.pageStart)}–${String(chunk.pageEnd)}`
    : `p. ${String(chunk.pageStart)}`;
}

/**
 * One passage: its number, section, pages and size, then its text (long ones folded). The one a
 * link points to opens in full, highlighted.
 */
export function PassageItem({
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
    const element = item.current;
    if (!focused || !element) return;
    // Centred when it fits; a passage taller than the screen starts at the top instead, or its
    // heading would end up above the viewport (the html's scroll padding keeps it clear of the
    // sticky header).
    const fits = element.getBoundingClientRect().height < window.innerHeight * 0.7;
    element.scrollIntoView({ block: fits ? 'center' : 'start' });
  }, [focused]);
  return (
    <li
      ref={item}
      aria-current={focused ? 'true' : undefined}
      className={
        focused
          ? 'scroll-mt-4 space-y-1 rounded-md border-b bg-highlight/30 px-2 py-3 ring-2 ring-warning/50 last:border-0'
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
