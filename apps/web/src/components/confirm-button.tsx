'use client';

import { useState, type ReactNode } from 'react';
import { Modal, ModalCancel } from '@/components/modal';
import { Button } from '@/components/ui/button';

/** A button that asks before doing something destructive. `onConfirm` returning false keeps it open. */
export function ConfirmButton({
  children,
  title,
  description,
  confirmLabel,
  onConfirm,
  variant = 'outline',
  size = 'sm',
  disabled,
}: {
  children: ReactNode;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  onConfirm: () => Promise<boolean>;
  variant?: 'outline' | 'destructive' | 'ghost';
  size?: 'sm' | 'default';
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  async function confirm() {
    setPending(true);
    const done = await onConfirm();
    setPending(false);
    if (done) setOpen(false);
  }

  return (
    <Modal
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button variant={variant} size={size} disabled={disabled}>
          {children}
        </Button>
      }
      title={title}
      description={description}
      footer={
        <>
          <ModalCancel />
          <Button variant="destructive" disabled={pending} onClick={() => void confirm()}>
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}
