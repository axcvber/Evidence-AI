/** Query keys start with the workspace ID so another workspace's cached data never shows up. */
export function searchKeys(workspaceId: string) {
  return {
    search: (body: unknown) => ['workspace', workspaceId, 'search', body] as const,
  };
}
