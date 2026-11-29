'use client';

import { collectionEndpoints } from '@evidence/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { browserApi } from '@/lib/api/browser-api';

// Keys start with the workspace ID so another workspace's cached data never shows up.
function useCollectionsKey() {
  return ['workspace', useWorkspace().workspace.id, 'collections'] as const;
}

/** The first 100 collections, by name (enough for the upload picker until 2.7). */
export function useCollections() {
  return useQuery({
    queryKey: useCollectionsKey(),
    queryFn: () => browserApi(collectionEndpoints.list, { query: { limit: 100 } }),
  });
}

export function useCreateCollection() {
  const queryClient = useQueryClient();
  const key = useCollectionsKey();
  return useMutation({
    mutationFn: (name: string) => browserApi(collectionEndpoints.create, { body: { name } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}
