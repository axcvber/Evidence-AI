'use client';

import type { DocumentDetail } from '@evidence/shared';
import { Users } from 'lucide-react';
import { useState } from 'react';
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
import { useUpdateSharing } from '@/features/documents/api/queries';
import {
  isCompleteChoice,
  SharingChoice,
  SharingPicker,
  toSharing,
} from '@/features/documents/components/sharing-picker';
import { Can } from '@/features/workspace/context/workspace-context';

/** Who can see the document, in one line. */
export function sharingSummary(sharing: DocumentDetail['sharing']): string {
  if (sharing.type === 'workspace') return 'Everyone in the workspace';
  const names = [...sharing.groups, ...sharing.users].map((entry) => entry.name);
  return `Only ${names.join(', ')}`;
}

function choiceOf(sharing: DocumentDetail['sharing']): SharingChoice {
  return sharing.type === 'workspace'
    ? { mode: 'workspace', groupIds: [], userIds: [] }
    : {
        mode: 'restricted',
        groupIds: sharing.groups.map((group) => group.id),
        userIds: sharing.users.map((user) => user.id),
      };
}

/** Mounted only while the dialog is open, so each opening starts from the saved sharing. */
function SharingForm({ document, onDone }: { document: DocumentDetail; onDone: () => void }) {
  const [choice, setChoice] = useState(() => choiceOf(document.sharing));
  const update = useUpdateSharing(document.id);

  async function save() {
    try {
      await update.mutateAsync(toSharing(choice));
      toast.success('Sharing saved. Search picks it up in a few seconds.');
      onDone();
    } catch {
      // Shown by the alert below.
    }
  }

  return (
    <>
      <SharingPicker choice={choice} disabled={update.isPending} onChange={setChoice} />
      {update.error && <ApiErrorAlert error={update.error} capability="documents.share" />}
      <DialogFooter>
        <Button
          onClick={() => void save()}
          disabled={!isCompleteChoice(choice) || update.isPending}
        >
          {update.isPending ? 'Saving…' : 'Save'}
        </Button>
      </DialogFooter>
    </>
  );
}

export function SharingDialog({ document }: { document: DocumentDetail }) {
  const [open, setOpen] = useState(false);
  return (
    <Can capability="documents.share">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button size="sm" variant="outline">
            <Users />
            Share
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Who can see “{document.title}”</DialogTitle>
            <DialogDescription>
              People who lose access can no longer open it, and it stops appearing in their search
              results and answers. While the change is applied, it is left out of everyone&apos;s
              search for a few seconds.
            </DialogDescription>
          </DialogHeader>
          {open && <SharingForm document={document} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </Can>
  );
}
