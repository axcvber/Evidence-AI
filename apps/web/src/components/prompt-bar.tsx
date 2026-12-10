import type { ComponentProps, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

// The rounded input bar of Ask and Search: an optional icon, a borderless field
// (PromptBarTextarea or PromptBarInput) and a round action button (PromptBarButton). The bar
// carries the border and the focus ring, so the field inside stays plain.

export function PromptBar({
  icon,
  action,
  className,
  children,
}: {
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex items-end gap-2 rounded-4xl border border-border bg-card py-1.5 pr-1.5 pl-4 shadow-sm transition-colors focus-within:ring-2 focus-within:ring-ring/20',
        className,
      )}
    >
      {icon && (
        <span className="flex h-9 shrink-0 items-center text-muted-foreground [&_svg]:size-4">
          {icon}
        </span>
      )}
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

const field =
  'rounded-none border-0 bg-transparent px-0 shadow-none focus-visible:border-0 focus-visible:ring-0 text-sm md:text-base';

/** Grows with its text up to a few lines. */
export function PromptBarTextarea({ className, ...props }: ComponentProps<typeof Textarea>) {
  return (
    <Textarea
      rows={1}
      className={cn(field, 'scrollbar-thin max-h-48 min-h-9 resize-none py-1.5', className)}
      {...props}
    />
  );
}

export function PromptBarInput({ className, ...props }: ComponentProps<typeof Input>) {
  return <Input className={cn(field, 'h-9', className)} {...props} />;
}

export function PromptBarButton({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button size="icon" className={cn('size-9 shrink-0 rounded-full', className)} {...props} />
  );
}
