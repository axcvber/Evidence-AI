'use client';

import type { DocumentSharing, DocumentStatus, DocumentSummary } from '@evidence/shared';
import { collectionEndpoints, documentEndpoints, inProgressStatuses } from '@evidence/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { browserApi } from '@/lib/api/browser-api';

const PAGE_SIZE = 25;
/** How often lists and pages refresh while a document is being indexed or re-shared. */
const POLL_MS = 2_000;

export interface DocumentFilter {
  collectionId?: string | undefined;
  status?: DocumentStatus | undefined;
}

// Keys start with the workspace ID so another workspace's cached data never shows up.
function useKeys() {
  const id = useWorkspace().workspace.id;
  return {
    collections: ['workspace', id, 'collections'] as const,
    documents: ['workspace', id, 'documents'] as const,
  };
}

const isBusy = (doc: Pick<DocumentSummary, 'status' | 'aclPending'>) =>
  inProgressStatuses.includes(doc.status) || doc.aclPending;

/** The first 100 collections, by name. */
export function useCollections() {
  return useQuery({
    queryKey: useKeys().collections,
    queryFn: () => browserApi(collectionEndpoints.list, { query: { limit: 100 } }),
  });
}

/** Readable documents, newest first; refreshes every 2 s while any shown is being indexed. */
export function useDocuments(filter: DocumentFilter) {
  const keys = useKeys();
  return useInfiniteQuery({
    queryKey: [...keys.documents, 'list', filter],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      browserApi(documentEndpoints.list, {
        query: { limit: PAGE_SIZE, cursor: pageParam, ...filter },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) => page.items.some(isBusy)) ? POLL_MS : false,
  });
}

export function useDocument(documentId: string) {
  const keys = useKeys();
  return useQuery({
    queryKey: [...keys.documents, 'detail', documentId],
    queryFn: () => browserApi(documentEndpoints.get, { params: { documentId } }),
    refetchInterval: (query) => (query.state.data && isBusy(query.state.data) ? POLL_MS : false),
  });
}

/** A version's chunks; `versionId` undefined means the current version (what search uses). */
export function useDocumentChunks(
  documentId: string,
  versionId: string | undefined,
  enabled: boolean,
  fromIndex?: number,
) {
  const keys = useKeys();
  return useInfiniteQuery({
    queryKey: [...keys.documents, 'chunks', documentId, versionId ?? 'current', fromIndex ?? 0],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      browserApi(documentEndpoints.listChunks, {
        params: { documentId },
        query: { limit: PAGE_SIZE, cursor: pageParam, versionId, fromIndex },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled,
  });
}

/** Any change to documents refreshes every document list and page of this workspace. */
export function useInvalidateDocuments() {
  const queryClient = useQueryClient();
  const keys = useKeys();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: keys.documents });
    await queryClient.invalidateQueries({ queryKey: keys.collections });
  };
}

export function useRetryDocument() {
  const invalidate = useInvalidateDocuments();
  return useMutation({
    mutationFn: (documentId: string) =>
      browserApi(documentEndpoints.retry, { params: { documentId } }),
    onSuccess: invalidate,
  });
}

export function useUpdateSharing(documentId: string) {
  const invalidate = useInvalidateDocuments();
  return useMutation({
    mutationFn: (sharing: DocumentSharing) =>
      browserApi(documentEndpoints.updateSharing, { params: { documentId }, body: sharing }),
    onSuccess: invalidate,
  });
}

export function useDeleteDocument() {
  const invalidate = useInvalidateDocuments();
  return useMutation({
    mutationFn: (documentId: string) =>
      browserApi(documentEndpoints.delete, { params: { documentId } }),
    onSuccess: invalidate,
  });
}

export function useCreateCollection() {
  const invalidate = useInvalidateDocuments();
  return useMutation({
    mutationFn: (name: string) => browserApi(collectionEndpoints.create, { body: { name } }),
    onSuccess: invalidate,
  });
}

export function useRenameCollection() {
  const invalidate = useInvalidateDocuments();
  return useMutation({
    mutationFn: ({ collectionId, name }: { collectionId: string; name: string }) =>
      browserApi(collectionEndpoints.update, { params: { collectionId }, body: { name } }),
    onSuccess: invalidate,
  });
}

export function useDeleteCollection() {
  const invalidate = useInvalidateDocuments();
  return useMutation({
    mutationFn: (collectionId: string) =>
      browserApi(collectionEndpoints.delete, { params: { collectionId } }),
    onSuccess: invalidate,
  });
}
