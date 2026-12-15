'use client';

import type { Collection, DocumentStatus } from '@evidence/shared';
import { documentStatuses } from '@evidence/shared';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CollectionActions } from './collection-actions';

/** The "no filter" value of the dropdowns. */
export const ALL = 'all';

/** Collection and status filters; editors also get the selected collection's actions. */
export function DocumentFilters({
  collections,
  collectionId,
  onCollectionChange,
  status,
  onStatusChange,
}: {
  collections: Collection[];
  collectionId: string;
  onCollectionChange: (collectionId: string) => void;
  status: DocumentStatus | typeof ALL;
  onStatusChange: (status: DocumentStatus | typeof ALL) => void;
}) {
  const selected = collections.find((c) => c.id === collectionId);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={collectionId} onValueChange={onCollectionChange}>
        <SelectTrigger className="w-56" aria-label="Collection">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All collections</SelectItem>
          {collections.map((collection) => (
            <SelectItem key={collection.id} value={collection.id}>
              {collection.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={status} onValueChange={(value) => onStatusChange(value as DocumentStatus)}>
        <SelectTrigger className="w-40" aria-label="Status">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Any status</SelectItem>
          {documentStatuses.map((value) => (
            <SelectItem key={value} value={value} className="capitalize">
              {value}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {selected && (
        <CollectionActions collection={selected} onDeleted={() => onCollectionChange(ALL)} />
      )}
    </div>
  );
}
