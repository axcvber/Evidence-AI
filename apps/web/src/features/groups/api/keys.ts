/** Query keys start with the workspace ID so another workspace's cached data never shows up. */
export function groupKeys(workspaceId: string) {
  return {
    all: ['workspace', workspaceId, 'groups'] as const,
    members: (groupId: string) => ['workspace', workspaceId, 'groups', groupId, 'members'] as const,
  };
}
