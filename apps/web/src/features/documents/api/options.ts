import type { DocumentStatus, DocumentSummary } from '@evidence/shared';
import { collectionEndpoints, documentEndpoints, inProgressStatuses } from '@evidence/shared';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import type { ApiCaller } from '@/lib/api/api-caller';
import { documentKeys } from './keys';

const PAGE_SIZE = 25;
/** How often lists and pages refresh while a document is being indexed or re-shared. */
export const POLL_MS = 2_000;

export interface DocumentFilter {
  collectionId?: string | undefined;
  status?: DocumentStatus | undefined;
}

export const isBusy = (doc: Pick<DocumentSummary, 'status' | 'aclPending'>) =>
  inProgressStatuses.includes(doc.status) || doc.aclPending;

/**
 * The first 100 collections, by name. Shared by the Documents page's server prefetch and
 * `useCollections`.
 */
export function collectionListOptions(workspaceId: string, api: ApiCaller) {
  return queryOptions({
    queryKey: documentKeys(workspaceId).collections,
    queryFn: () => api(collectionEndpoints.list, { query: { limit: 100 } }),
  });
}

/**
 * Readable documents, newest first; refreshes every 2 s while any shown is being indexed.
 * Shared by the Documents page's server prefetch (no filter) and `useDocuments`.
 */
export function documentListOptions(workspaceId: string, filter: DocumentFilter, api: ApiCaller) {
  return infiniteQueryOptions({
    queryKey: [...documentKeys(workspaceId).documents, 'list', filter],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(documentEndpoints.list, {
        query: { limit: PAGE_SIZE, cursor: pageParam, ...filter },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) => page.items.some(isBusy)) ? POLL_MS : false,
  });
}

/**
 * One document with its versions and sharing; refreshes every 2 s while it is being indexed or
 * re-shared. Shared by the document page's server prefetch and `useDocument`.
 */
export function documentDetailOptions(workspaceId: string, documentId: string, api: ApiCaller) {
  return queryOptions({
    queryKey: [...documentKeys(workspaceId).documents, 'detail', documentId],
    queryFn: () => api(documentEndpoints.get, { params: { documentId } }),
    refetchInterval: (query) => (query.state.data && isBusy(query.state.data) ? POLL_MS : false),
  });
}

/**
 * A version's passages; `versionId` undefined means the current version (what search uses),
 * `fromIndex` the passage to start at. Shared by the document page's server prefetch and
 * `useDocumentChunks`.
 */
export function documentChunksOptions(
  workspaceId: string,
  documentId: string,
  versionId: string | undefined,
  fromIndex: number | undefined,
  api: ApiCaller,
) {
  return infiniteQueryOptions({
    queryKey: [
      ...documentKeys(workspaceId).documents,
      'chunks',
      documentId,
      versionId ?? 'current',
      fromIndex ?? 0,
    ],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(documentEndpoints.listChunks, {
        params: { documentId },
        query: { limit: PAGE_SIZE, cursor: pageParam, versionId, fromIndex },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}
