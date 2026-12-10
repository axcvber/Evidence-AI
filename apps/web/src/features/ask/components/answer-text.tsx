'use client';

import type { ChatCitation, CitationVerdict } from '@evidence/shared';
import { TriangleAlert } from 'lucide-react';
import { Fragment, useMemo } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { answerBlocks, type Inline } from '../lib/answer-blocks';

// Colour plus a border style, so the verdict doesn't rest on colour alone: solid for supported,
// dashed for partial, dotted for unchecked; unsupported sentences also get a wavy underline
// and a warning icon.
const verdictStyles: Record<CitationVerdict | 'pending', string> = {
  pending: 'border-border bg-muted text-foreground',
  supported: 'border-success/30 bg-success-soft text-success',
  partial: 'border-dashed border-warning/60 bg-warning-soft text-warning',
  unsupported: 'border-danger/40 bg-danger-soft text-danger',
  invalid_source: 'border-danger/40 bg-danger-soft text-danger',
  unverified: 'border-dotted border-muted-foreground/60 bg-muted text-muted-foreground',
};

function verdictLabel(verdict: CitationVerdict | null, n: number): string {
  switch (verdict) {
    case 'supported':
      return `Source ${String(n)} backs this sentence`;
    case 'partial':
      return `Source ${String(n)} backs part of this sentence`;
    case 'unsupported':
      return `Source ${String(n)} doesn't back this sentence`;
    case 'invalid_source':
      return `There is no source ${String(n)}`;
    case 'unverified':
      return `Source ${String(n)}: couldn't be checked`;
    default:
      return `Source ${String(n)}`;
  }
}

function CitationChip({
  n,
  verdict,
  onOpen,
}: {
  n: number;
  verdict: CitationVerdict | null;
  onOpen: (n: number) => void;
}) {
  const label = verdictLabel(verdict, n);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          data-verdict={verdict ?? 'pending'}
          disabled={verdict === 'invalid_source'}
          onClick={() => onOpen(n)}
          className={cn(
            'mx-0.5 inline-flex h-5 min-w-5 -translate-y-0.5 items-center justify-center rounded-md border px-1 align-middle text-[11px] font-medium tabular-nums transition-colors hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default',
            verdictStyles[verdict ?? 'pending'],
          )}
        >
          {n}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function FlagWarning() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="img"
          aria-label="The cited source doesn't support this claim"
          data-testid="unsupported-flag"
          className="ml-0.5 inline-flex align-middle text-warning"
        >
          <TriangleAlert className="size-3.5" />
        </span>
      </TooltipTrigger>
      <TooltipContent>The cited source doesn&apos;t support this claim</TooltipContent>
    </Tooltip>
  );
}

function Inlines({ inlines, onOpen }: { inlines: Inline[]; onOpen: (n: number) => void }) {
  return inlines.map((inline, i) => {
    if (inline.type === 'cite') {
      return <CitationChip key={i} n={inline.n} verdict={inline.verdict} onOpen={onOpen} />;
    }
    const text = inline.code ? (
      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{inline.text}</code>
    ) : (
      inline.text
    );
    return (
      <Fragment key={i}>
        <span
          className={cn(
            inline.bold && 'font-semibold',
            inline.flagged &&
              'underline decoration-warning decoration-wavy decoration-1 underline-offset-4',
          )}
        >
          {text}
        </span>
        {inline.flagEnd && <FlagWarning />}
      </Fragment>
    );
  });
}

/** An answer with its citation chips; `citations` null while it streams. */
export function AnswerText({
  text,
  citations,
  streaming,
  onOpenSource,
}: {
  text: string;
  citations: ChatCitation[] | null;
  streaming: boolean;
  onOpenSource: (n: number) => void;
}) {
  const blocks = useMemo(
    () => answerBlocks(text, citations, { streaming }),
    [text, citations, streaming],
  );
  return (
    <div className="space-y-3 leading-7">
      {blocks.map((block, i) => {
        if (block.type === 'heading') {
          return (
            <p key={i} className="font-semibold">
              <Inlines inlines={block.inlines} onOpen={onOpenSource} />
            </p>
          );
        }
        if (block.type === 'list') {
          const List = block.ordered ? 'ol' : 'ul';
          return (
            <List
              key={i}
              className={cn('space-y-1 pl-6', block.ordered ? 'list-decimal' : 'list-disc')}
            >
              {block.items.map((item, j) => (
                <li key={j}>
                  <Inlines inlines={item} onOpen={onOpenSource} />
                </li>
              ))}
            </List>
          );
        }
        return (
          <p key={i}>
            {block.lines.map((line, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                <Inlines inlines={line} onOpen={onOpenSource} />
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
