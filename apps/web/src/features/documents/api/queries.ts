'use client';

import type { DocumentSharing } from '@evidence/shared';
import { collectionEndpoints, documentEndpoints } from '@evidence/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { browserApi } from '@/lib/api/browser-api';
import { documentKeys } from './keys';
import {
  collectionListOptions,
  documentChunksOptions,
  documentDetailOptions,
  type DocumentFilter,
  documentListOptions,
} from './options';

function useKeys() {
  return documentKeys(useWorkspace().workspace.id);
}

/** The first 100 collections, by name. */
export function useCollections() {
  return useQuery(collectionListOptions(useWorkspace().workspace.id, browserApi));
}

/** Readable documents, newest first; refreshes every 2 s while any shown is being indexed. */
export function useDocuments(filter: DocumentFilter) {
  return useInfiniteQuery(documentListOptions(useWorkspace().workspace.id, filter, browserApi));
}

export function useDocument(documentId: string) {
  return useQuery(documentDetailOptions(useWorkspace().workspace.id, documentId, browserApi));
}

/** A version's chunks; `versionId` undefined means the current version (what search uses). */
export function useDocumentChunks(
  documentId: string,
  versionId: string | undefined,
  enabled: boolean,
  fromIndex?: number,
) {
  const workspaceId = useWorkspace().workspace.id;
  return useInfiniteQuery({
    ...documentChunksOptions(workspaceId, documentId, versionId, fromIndex, browserApi),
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
