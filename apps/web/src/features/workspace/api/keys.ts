/** Query keys start with the workspace ID so another workspace's cached data never shows up. */
export function workspaceKeys(workspaceId: string) {
  return {
    settings: ['workspace', workspaceId, 'settings'] as const,
  };
}
