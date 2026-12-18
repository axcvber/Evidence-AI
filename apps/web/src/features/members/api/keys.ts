/** Query keys start with the workspace ID so another workspace's cached data never shows up. */
export function memberKeys(workspaceId: string) {
  return {
    /** The workspace with its members and invitations (Better Auth's full organization). */
    all: ['workspace', workspaceId, 'members'] as const,
  };
}
