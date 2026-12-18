'use client';

import type { Collection } from '@evidence/shared';
import { Pencil } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { toast } from 'sonner';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { ConfirmButton } from '@/components/confirm-button';
import { Modal, ModalFooter } from '@/components/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Can } from '@/features/workspace/context/workspace-context';
import { formText } from '@/lib/form-data';
import { useDeleteCollection, useRenameCollection } from '../../api/queries';

/** Rename or delete the selected collection (editors and above). */
export function CollectionActions({
  collection,
  onDeleted,
}: {
  collection: Collection;
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rename = useRenameCollection();
  const remove = useDeleteCollection();

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = formText(new FormData(event.currentTarget), 'name');
    rename.mutate(
      { collectionId: collection.id, name },
      {
        onSuccess: () => {
          toast.success('Collection renamed');
          setOpen(false);
        },
      },
    );
  }

  return (
    <Can capability="documents.upload">
      <Modal
        open={open}
        onOpenChange={setOpen}
        trigger={
          <Button variant="ghost" size="sm">
            <Pencil /> Edit collection
          </Button>
        }
        title={<>Edit “{collection.name}”</>}
      >
        <form id="rename-collection" onSubmit={onSubmit} className="space-y-2">
          <Label htmlFor="collection-name">Name</Label>
          <Input
            id="collection-name"
            name="name"
            defaultValue={collection.name}
            maxLength={80}
            required
          />
        </form>
        {rename.error && <ApiErrorAlert error={rename.error} capability="documents.upload" />}
        <ModalFooter className="sm:justify-between">
          <ConfirmButton
            variant="destructive"
            title={`Delete “${collection.name}”?`}
            description="Only an empty collection can be deleted."
            confirmLabel="Delete collection"
            onConfirm={async () => {
              try {
                await remove.mutateAsync(collection.id);
                toast.success('Collection deleted');
                setOpen(false);
                onDeleted();
                return true;
              } catch (error) {
                toast.error(error instanceof Error ? error.message : 'Could not delete');
                return false;
              }
            }}
          >
            Delete
          </ConfirmButton>
          <Button type="submit" form="rename-collection" disabled={rename.isPending}>
            Save
          </Button>
        </ModalFooter>
      </Modal>
    </Can>
  );
}
