/** Query keys start with the workspace ID so another workspace's cached data never shows up. */
export function documentKeys(workspaceId: string) {
  return {
    collections: ['workspace', workspaceId, 'collections'] as const,
    documents: ['workspace', workspaceId, 'documents'] as const,
  };
}
