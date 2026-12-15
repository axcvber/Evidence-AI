'use client';

import { useSearchParams } from 'next/navigation';
import { isDate, isFileType, type SearchParams } from '../lib/search-params';

/** The question and filters from the URL; unknown values are ignored. */
export function useSearchUrl(): SearchParams {
  const params = useSearchParams();
  const type = params.get('type');
  const date = params.get('date');
  return {
    q: params.get('q') ?? '',
    collection: params.get('collection') ?? undefined,
    type: isFileType(type) ? type : undefined,
    date: isDate(date) ? date : undefined,
  };
}
