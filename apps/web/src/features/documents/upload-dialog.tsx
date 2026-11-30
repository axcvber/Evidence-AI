'use client';

import { ROUTES, titleFromFileName, UPLOAD_ACCEPT } from '@evidence/shared';
import { Copy, Upload } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { useCollections, useCreateCollection } from '@/features/documents/queries';
import { UploadStep, useUploadDocument } from '@/features/documents/use-upload-document';
import { useGroups } from '@/features/groups/queries';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { isApiError } from '@/lib/api/api-error';

const NEW_COLLECTION = '__new__';

/** The same file is already a document the user can read: point to it instead of failing. */
function UploadError({ error }: { error: unknown }) {
  const { workspace } = useWorkspace();
  if (!isApiError(error, 'DUPLICATE_DOCUMENT')) {
    return <ApiErrorAlert error={error} capability="documents.upload" />;
  }
  return (
    <Alert>
      <Copy />
      <AlertTitle>Already uploaded</AlertTitle>
      <AlertDescription>
        {error.message} {/* Links to the list until documents get their own page (step 2.7). */}
        <Link className="underline" href={ROUTES.WORKSPACE(workspace.slug).DOCUMENTS}>
          Go to documents
        </Link>
      </AlertDescription>
    </Alert>
  );
}

const stepLabels: Record<UploadStep, string> = {
  hashing: 'Checking the file…',
  uploading: 'Uploading…',
  creating: 'Adding the document…',
};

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

/** Mounted only while the dialog is open: fresh collections and groups, fresh state. */
function UploadForm({
  onBusyChange,
  onDone,
}: {
  onBusyChange: (busy: boolean) => void;
  onDone: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [collectionId, setCollectionId] = useState('');
  const [newCollection, setNewCollection] = useState('');
  const [shareWith, setShareWith] = useState<'workspace' | 'groups'>('workspace');
  const [groupIds, setGroupIds] = useState<string[]>([]);

  const collections = useCollections();
  const createCollection = useCreateCollection();
  const upload = useUploadDocument();

  const collectionItems = collections.data?.items ?? [];
  // With no collections yet, the only choice is to create one.
  const creating = collectionId === NEW_COLLECTION || collectionItems.length === 0;
  const busy = upload.isPending || createCollection.isPending;
  const ready =
    file !== null &&
    (creating ? newCollection.trim() !== '' : collectionId !== '') &&
    (shareWith === 'workspace' || groupIds.length > 0);

  useEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);

  async function submit() {
    if (!file) return;
    const targetId = creating
      ? (await createCollection.mutateAsync(newCollection.trim())).id
      : collectionId;
    setCollectionId(targetId);
    const document = await upload.mutateAsync({
      file,
      collectionId: targetId,
      title,
      sharing: shareWith === 'workspace' ? { type: 'workspace' } : { type: 'groups', groupIds },
    });
    toast.success(`"${document.title}" uploaded and queued for indexing`);
    onDone();
  }

  return (
    <>
      <div className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="upload-file">File</Label>
          <Input
            id="upload-file"
            type="file"
            accept={UPLOAD_ACCEPT}
            disabled={busy}
            onChange={(e) => {
              const chosen = e.target.files?.[0] ?? null;
              setFile(chosen);
              if (chosen && !title) setTitle(titleFromFileName(chosen.name));
            }}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="upload-title">Title</Label>
          <Input
            id="upload-title"
            value={title}
            maxLength={200}
            disabled={busy}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="upload-collection">Collection</Label>
          {collectionItems.length > 0 && (
            <Select value={collectionId} disabled={busy} onValueChange={setCollectionId}>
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
              disabled={busy}
              onChange={(e) => setNewCollection(e.target.value)}
            />
          )}
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Who can see it</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="share-with"
              checked={shareWith === 'workspace'}
              disabled={busy}
              onChange={() => setShareWith('workspace')}
            />
            Everyone in the workspace
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="share-with"
              checked={shareWith === 'groups'}
              disabled={busy}
              onChange={() => setShareWith('groups')}
            />
            Only selected groups
          </label>
          {shareWith === 'groups' && <GroupPicker selected={groupIds} onChange={setGroupIds} />}
        </fieldset>

        {upload.step && (
          <div className="space-y-1" role="status">
            <p className="text-sm text-muted-foreground">{stepLabels[upload.step]}</p>
            {upload.step === 'uploading' && (
              <div className="h-2 overflow-hidden rounded bg-muted">
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${Math.round(upload.progress * 100)}%` }}
                />
              </div>
            )}
          </div>
        )}

        {createCollection.error && (
          <ApiErrorAlert error={createCollection.error} capability="documents.upload" />
        )}
        {upload.error && <UploadError error={upload.error} />}
      </div>

      <DialogFooter>
        <Button
          onClick={() => {
            submit().catch(() => undefined); // errors are shown by the alerts above
          }}
          disabled={!ready || busy}
        >
          Upload
        </Button>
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
          <DialogTitle>Upload a document</DialogTitle>
          <DialogDescription>PDF, Word (.docx), Markdown or text, up to 50 MB.</DialogDescription>
        </DialogHeader>
        {open && <UploadForm onBusyChange={setBusy} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}
