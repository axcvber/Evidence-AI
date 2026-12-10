/** Query keys start with the workspace ID so another workspace's cached data never shows up. */
export function conversationKeys(workspaceId: string) {
  return {
    all: ['workspace', workspaceId, 'conversations'] as const,
    list: (q: string) => ['workspace', workspaceId, 'conversations', 'list', q] as const,
    detail: (conversationId: string) =>
      ['workspace', workspaceId, 'conversations', 'detail', conversationId] as const,
  };
}
