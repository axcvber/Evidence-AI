'use client';

import type { DocumentSummary } from '@evidence/shared';
import { inProgressStatuses, ROUTES } from '@evidence/shared';
import { FileUp, Upload } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Dropzone, precheckFile } from '@/features/documents/components/dropzone';
import { useInvalidateDocuments } from '@/features/documents/api/queries';
import { UploadStep, useUploadDocument } from '@/features/documents/hooks/use-upload-document';
import { Can, useWorkspace } from '@/features/workspace/context/workspace-context';
import { isApiError } from '@/lib/api/api-error';

const stepLabels: Record<UploadStep, string> = {
  hashing: 'Checking…',
  uploading: 'Uploading…',
  creating: 'Adding…',
};

/** Mounted only while the dialog is open, so each opening starts empty. */
function NewVersionForm({
  document,
  onBusyChange,
  onDone,
}: {
  document: Pick<DocumentSummary, 'id' | 'title' | 'version'>;
  onBusyChange: (busy: boolean) => void;
  onDone: () => void;
}) {
  const { workspace } = useWorkspace();
  const [file, setFile] = useState<File | null>(null);
  const upload = useUploadDocument();
  const invalidate = useInvalidateDocuments();
  const invalid = file ? precheckFile(file) : null;

  function submit() {
    if (!file) return;
    onBusyChange(true);
    upload.mutate(
      { file, newVersionOf: document.id },
      {
        onSuccess: (updated) => {
          void invalidate();
          toast.success(`Version ${String(updated.version)} queued for indexing`);
          onDone();
        },
        onSettled: () => onBusyChange(false),
      },
    );
  }

  const error = upload.error;
  const duplicateOf =
    isApiError(error, 'DUPLICATE_DOCUMENT') && error.details
      ? (error.details as { documentId: string }).documentId
      : null;

  return (
    <>
      <div className="min-w-0 space-y-3">
        <Dropzone
          disabled={upload.isPending}
          onFiles={([chosen]) => {
            setFile(chosen ?? null);
            upload.reset();
          }}
        />
        {file && (
          <p className="flex items-center gap-2 text-sm">
            <FileUp className="size-4 text-muted-foreground" />
            <span className="min-w-0 truncate font-medium" title={file.name}>
              {file.name}
            </span>
            {upload.isPending && upload.step && (
              <span className="text-muted-foreground">
                {stepLabels[upload.step]}
                {upload.step === 'uploading' && ` ${String(Math.round(upload.progress * 100))}%`}
              </span>
            )}
          </p>
        )}
        {invalid && <p className="text-sm text-destructive">{invalid.message}</p>}
        {error && (
          <p className="text-sm text-destructive">
            {error.message}{' '}
            {duplicateOf && (
              <Link
                className="underline"
                href={ROUTES.WORKSPACE(workspace.slug).DOCUMENT(duplicateOf)}
              >
                Open it
              </Link>
            )}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button onClick={submit} disabled={!file || invalid !== null || upload.isPending}>
          {upload.isPending ? 'Uploading…' : `Upload as version ${String(document.version + 1)}`}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Replaces a document's file with a new version (editors and above). Its sharing, title and
 * collection stay; search keeps using the current version until the new one is ready.
 */
export function NewVersionDialog({
  document,
}: {
  document: Pick<DocumentSummary, 'id' | 'title' | 'status' | 'version'>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const indexing = inProgressStatuses.includes(document.status);

  return (
    <Can capability="documents.upload">
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <DialogTrigger asChild>
          <Button
            size="sm"
            variant="outline"
            disabled={indexing}
            title={indexing ? 'Wait until the current version finishes indexing' : undefined}
          >
            <Upload /> New version
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New version of “{document.title}”</DialogTitle>
            <DialogDescription>
              It keeps the document&apos;s title, collection and sharing. Search keeps using the
              current version until the new one is indexed.
            </DialogDescription>
          </DialogHeader>
          {open && (
            <NewVersionForm
              document={document}
              onBusyChange={setBusy}
              onDone={() => setOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </Can>
  );
}
