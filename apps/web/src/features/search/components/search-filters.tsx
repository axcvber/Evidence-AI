'use client';

import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useCollections } from '@/features/documents/api/queries';
import {
  ANY,
  dateLabels,
  isDate,
  isFileType,
  type SearchDate,
  type SearchParams,
  searchFileTypes,
  typeLabels,
} from '../lib/search-params';

/** Collection, file type and date filters, and a way to clear them. */
export function SearchFilters({
  params,
  onChange,
}: {
  params: SearchParams;
  onChange: (next: SearchParams) => void;
}) {
  const collections = useCollections().data?.items ?? [];
  const filtered = Boolean(params.collection ?? params.type ?? params.date);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={params.collection ?? ANY}
        onValueChange={(value) =>
          onChange({ ...params, collection: value === ANY ? undefined : value })
        }
      >
        <SelectTrigger className="w-52" aria-label="Collection">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>All collections</SelectItem>
          {collections.map((collection) => (
            <SelectItem key={collection.id} value={collection.id}>
              {collection.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={params.type ?? ANY}
        onValueChange={(value) =>
          onChange({ ...params, type: isFileType(value) ? value : undefined })
        }
      >
        <SelectTrigger className="w-36" aria-label="Type">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>Any type</SelectItem>
          {searchFileTypes.map((type) => (
            <SelectItem key={type} value={type}>
              {typeLabels[type]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={params.date ?? ANY}
        onValueChange={(value) => onChange({ ...params, date: isDate(value) ? value : undefined })}
      >
        <SelectTrigger className="w-36" aria-label="Updated">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>Any time</SelectItem>
          {(Object.keys(dateLabels) as SearchDate[]).map((date) => (
            <SelectItem key={date} value={date}>
              {dateLabels[date]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {filtered && (
        <Button variant="ghost" size="sm" onClick={() => onChange({ q: params.q })}>
          Clear filters
        </Button>
      )}
    </div>
  );
}
