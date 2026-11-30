'use client';

import { ROUTES } from '@evidence/shared';
import { CheckCircle2, Copy, FileUp, Loader2, Upload, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ApiErrorAlert } from '@/components/api-error-alert';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Dropzone, precheckFile } from '@/features/documents/dropzone';
import {
  useCollections,
  useCreateCollection,
  useInvalidateDocuments,
} from '@/features/documents/queries';
import { UploadStep, useUploadDocument } from '@/features/documents/use-upload-document';
import { useGroups } from '@/features/groups/queries';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { isApiError } from '@/lib/api/api-error';

const NEW_COLLECTION = '__new__';

const stepLabels: Record<UploadStep, string> = {
  hashing: 'Checking…',
  uploading: 'Uploading…',
  creating: 'Adding…',
};

type ItemState =
  | { state: 'waiting' }
  | { state: 'invalid'; message: string }
  | { state: 'working' }
  | { state: 'done'; documentId: string }
  | { state: 'duplicate'; message: string; documentId: string }
  | { state: 'failed'; message: string };

interface Item {
  key: string;
  file: File;
  status: ItemState;
}

/** A failed upload as a row state: a duplicate links to the copy the user can already read. */
function failure(error: unknown): ItemState {
  const message = error instanceof Error ? error.message : 'Upload failed';
  if (isApiError(error, 'DUPLICATE_DOCUMENT')) {
    const { documentId } = error.details as { documentId: string };
    return { state: 'duplicate', message, documentId };
  }
  return { state: 'failed', message };
}

function GroupPicker({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (groupIds: string[]) => void;
}) {
  const groups = useGroups();
  const items = groups.data?.pages.flatMap((page) => page.items) ?? [];
  if (groups.isPending) return <p className="text-sm text-muted-foreground">Loading groups…</p>;
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        This workspace has no groups yet. An admin can create them in settings.
      </p>
    );
  }
  return (
    <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-2">
      {items.map((group) => (
        <label key={group.id} className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={selected.includes(group.id)}
            onChange={(e) =>
              onChange(
                e.target.checked
                  ? [...selected, group.id]
                  : selected.filter((id) => id !== group.id),
              )
            }
          />
          {group.name}
        </label>
      ))}
    </div>
  );
}

function ItemRow({
  item,
  step,
  progress,
}: {
  item: Item;
  step: UploadStep | null;
  progress: number;
}) {
  const { workspace } = useWorkspace();
  const routes = ROUTES.WORKSPACE(workspace.slug);
  const { status } = item;
  return (
    <li className="flex items-start gap-2 text-sm">
      {status.state === 'done' && <CheckCircle2 className="mt-0.5 size-4 text-green-600" />}
      {status.state === 'working' && <Loader2 className="mt-0.5 size-4 animate-spin" />}
      {status.state === 'duplicate' && <Copy className="mt-0.5 size-4 text-muted-foreground" />}
      {(status.state === 'failed' || status.state === 'invalid') && (
        <XCircle className="mt-0.5 size-4 text-destructive" />
      )}
      {status.state === 'waiting' && <FileUp className="mt-0.5 size-4 text-muted-foreground" />}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium" title={item.file.name}>
          {item.file.name}
        </p>
        {status.state === 'working' && step && (
          <p className="text-muted-foreground">
            {stepLabels[step]}
            {step === 'uploading' && ` ${Math.round(progress * 100)}%`}
          </p>
        )}
        {status.state === 'done' && (
          <p className="text-muted-foreground">
            Queued for indexing ·{' '}
            <Link className="underline" href={routes.DOCUMENT(status.documentId)}>
              Open
            </Link>
          </p>
        )}
        {status.state === 'duplicate' && (
          <p className="text-muted-foreground">
            {status.message}{' '}
            <Link className="underline" href={routes.DOCUMENT(status.documentId)}>
              Open it
            </Link>
          </p>
        )}
        {(status.state === 'failed' || status.state === 'invalid') && (
          <p className="text-destructive">{status.message}</p>
        )}
      </div>
    </li>
  );
}

/** Mounted only while the dialog is open: fresh collections and groups, fresh state. */
function UploadForm({
  onBusyChange,
  onDone,
}: {
  onBusyChange: (busy: boolean) => void;
  onDone: () => void;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [collectionId, setCollectionId] = useState('');
  const [newCollection, setNewCollection] = useState('');
  const [shareWith, setShareWith] = useState<'workspace' | 'groups'>('workspace');
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [running, setRunning] = useState(false);

  const collections = useCollections();
  const createCollection = useCreateCollection();
  const upload = useUploadDocument();
  const invalidate = useInvalidateDocuments();

  const collectionItems = collections.data?.items ?? [];
  // With no collections yet, the only choice is to create one.
  const creating = collectionId === NEW_COLLECTION || collectionItems.length === 0;
  const waiting = items.filter((item) => item.status.state === 'waiting');
  const finished = items.length > 0 && waiting.length === 0 && !running;
  const ready =
    waiting.length > 0 &&
    (creating ? newCollection.trim() !== '' : collectionId !== '') &&
    (shareWith === 'workspace' || groupIds.length > 0);

  useEffect(() => {
    onBusyChange(running);
  }, [running, onBusyChange]);

  function addFiles(files: File[]) {
    const added = files.map((file) => ({
      key: `${file.name}-${String(file.size)}-${String(file.lastModified)}-${crypto.randomUUID()}`,
      file,
      status: precheckFile(file) ?? { state: 'waiting' },
    }));
    setItems((current) => [...current, ...added]);
  }

  function setStatus(key: string, status: ItemState) {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, status } : item)));
  }

  async function submit() {
    setRunning(true);
    try {
      const targetId = creating
        ? (await createCollection.mutateAsync(newCollection.trim())).id
        : collectionId;
      setCollectionId(targetId);
      let uploaded = 0;
      // One at a time, so each file's progress is clear and the browser isn't saturated.
      for (const item of waiting) {
        setStatus(item.key, { state: 'working' });
        try {
          const document = await upload.mutateAsync({
            file: item.file,
            collectionId: targetId,
            sharing:
              shareWith === 'workspace' ? { type: 'workspace' } : { type: 'groups', groupIds },
          });
          setStatus(item.key, { state: 'done', documentId: document.id });
          uploaded++;
        } catch (error) {
          setStatus(item.key, failure(error));
        }
      }
      await invalidate();
      if (uploaded > 0) {
        toast.success(
          uploaded === 1
            ? 'Uploaded and queued for indexing'
            : `${String(uploaded)} files uploaded and queued for indexing`,
        );
      }
      if (uploaded === waiting.length) onDone();
    } catch {
      // A failed collection is shown by the alert below.
    } finally {
      setRunning(false);
    }
  }

  return (
    <>
      <div className="min-w-0 space-y-4">
        <Dropzone multiple disabled={running} onFiles={addFiles} />

        {items.length > 0 && (
          <ul className="max-h-48 space-y-2 overflow-y-auto">
            {items.map((item) => (
              <ItemRow key={item.key} item={item} step={upload.step} progress={upload.progress} />
            ))}
          </ul>
        )}

        <div className="space-y-2">
          <Label htmlFor="upload-collection">Collection</Label>
          {collectionItems.length > 0 && (
            <Select value={collectionId} disabled={running} onValueChange={setCollectionId}>
              <SelectTrigger id="upload-collection" className="w-full">
                <SelectValue placeholder="Choose a collection" />
              </SelectTrigger>
              <SelectContent>
                {collectionItems.map((collection) => (
                  <SelectItem key={collection.id} value={collection.id}>
                    {collection.name}
                  </SelectItem>
                ))}
                <SelectItem value={NEW_COLLECTION}>New collection…</SelectItem>
              </SelectContent>
            </Select>
          )}
          {creating && (
            <Input
              id={collectionItems.length > 0 ? 'upload-new-collection' : 'upload-collection'}
              aria-label="New collection name"
              placeholder="New collection name"
              value={newCollection}
              maxLength={80}
              disabled={running}
              onChange={(e) => setNewCollection(e.target.value)}
            />
          )}
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Who can see them</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="share-with"
              checked={shareWith === 'workspace'}
              disabled={running}
              onChange={() => setShareWith('workspace')}
            />
            Everyone in the workspace
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="share-with"
              checked={shareWith === 'groups'}
              disabled={running}
              onChange={() => setShareWith('groups')}
            />
            Only selected groups
          </label>
          {shareWith === 'groups' && <GroupPicker selected={groupIds} onChange={setGroupIds} />}
        </fieldset>

        {createCollection.error && (
          <ApiErrorAlert error={createCollection.error} capability="documents.upload" />
        )}
      </div>

      <DialogFooter>
        {finished ? (
          <Button variant="outline" onClick={onDone}>
            Close
          </Button>
        ) : (
          <Button onClick={() => void submit()} disabled={!ready || running}>
            {running
              ? 'Uploading…'
              : waiting.length > 1
                ? `Upload ${String(waiting.length)} files`
                : 'Upload'}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

export function UploadDialog() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <Upload /> Upload
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Upload documents</DialogTitle>
          <DialogDescription>
            Files are indexed in the background; you can close this once they&apos;re uploaded.
          </DialogDescription>
        </DialogHeader>
        {open && <UploadForm onBusyChange={setBusy} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}
