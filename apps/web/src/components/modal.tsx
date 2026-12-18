'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

const sizes = {
  sm: '',
  md: 'sm:max-w-md',
  lg: 'sm:max-w-lg',
  xl: 'sm:max-w-2xl',
} as const;

/**
 * The app's modal: a trigger, a title with an optional description, the body, and an optional
 * footer. Open state is its own unless `open` is passed (then `onOpenChange` sets it); either
 * way `onOpenChange` hears every change. `locked` keeps it open (an upload in progress). The
 * body scrolls when it is taller than the screen.
 *
 * The body unmounts once the close animation ends, so a form inside starts fresh on every
 * opening: never render the body conditionally on `open`, or it disappears before the
 * animation plays.
 */
export function Modal({
  trigger,
  title,
  description,
  children,
  footer,
  open,
  onOpenChange,
  locked = false,
  size = 'sm',
  className,
}: {
  /** The element that opens it (a Button); rendered as is. */
  trigger?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons at the bottom. A form that owns its buttons renders `ModalFooter` itself. */
  footer?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** While true, closing (Escape, outside click, the close button) is ignored. */
  locked?: boolean;
  size?: keyof typeof sizes;
  className?: string;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const isOpen = open ?? ownOpen;

  function change(next: boolean) {
    if (locked && !next) return;
    if (open === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  }

  return (
    <Dialog open={isOpen} onOpenChange={change}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      {/* [&>*]:min-w-0: the content is a grid, whose items would otherwise grow to fit long
          unbroken text (an email, a file name) and push past the modal's edge. */}
      <DialogContent
        className={cn('max-h-[90svh] overflow-y-auto [&>*]:min-w-0', sizes[size], className)}
      >
        {/* min-w-0 lets the header shrink to the modal's width, so a long unbroken title (a file
            name) ends with "…" instead of widening the modal; pr-6 keeps it clear of the close
            button in the corner. */}
        <DialogHeader className="min-w-0">
          <DialogTitle className="truncate pr-6">{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

/** The footer row, for a form inside a modal that renders its own buttons. */
export const ModalFooter = DialogFooter;

/** A button that closes the modal without doing anything; `disabled` while work is running. */
export function ModalCancel({
  children = 'Cancel',
  disabled,
}: {
  children?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <DialogClose asChild>
      <Button variant="outline" disabled={disabled}>
        {children}
      </Button>
    </DialogClose>
  );
}
