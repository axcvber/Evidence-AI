import { cn } from '@/lib/utils';

/**
 * The mark: a citation bracket pair, `[E]`. The opening bracket with its middle bar is the E,
 * and the dot is a verified citation, in the "supported" green the app gives them. Theme
 * colours only (globals.css), so it follows the palette. The viewBox is cropped to the strokes,
 * so the box is the visible mark (text can line up with its edges); size it with an `h-*`
 * class (the width follows). Decorative unless given a `title`.
 */
export function LogoMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox="5.625 4.125 20.75 23.75"
      fill="none"
      className={cn('h-8 w-auto shrink-0', className)}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <g className="stroke-primary" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round">
        {/* The E: an opening bracket with a middle bar. */}
        <path d="M13 5.5H7V26.5H13" />
        <path d="M7 16H12" />
        {/* The closing bracket. */}
        <path d="M19 5.5H25V26.5H19" />
      </g>
      <circle cx="17.25" cy="16" r="2.25" className="fill-success" />
    </svg>
  );
}

/**
 * The full logo: the mark, the "Evidence AI" wordmark and the "Knowledge assistant" line. The
 * words are text in the app's font, so screen readers read them and the mark stays decorative.
 * Both lines are trimmed to their cap height and baseline (`text-box`), so the wordmark's top
 * and the descriptor's baseline sit on the mark's top and bottom edges.
 */
export function Logo({ className }: { className?: string }) {
  const trimmed = '[text-box:trim-both_cap_alphabetic] leading-none';
  return (
    <span className={cn('inline-flex items-stretch gap-2.5 text-left', className)}>
      <LogoMark className="h-7" />
      <span className="flex flex-col justify-between">
        <span className={cn('font-semibold tracking-tight text-foreground', trimmed, 'text-lg')}>
          Evidence <span className="font-normal text-primary">AI</span>
        </span>
        <span
          className={cn(
            'font-medium tracking-[0.22em] text-muted-foreground uppercase',
            trimmed,
            'text-[0.6rem]',
          )}
        >
          Knowledge assistant
        </span>
      </span>
    </span>
  );
}
