/** Query keys start with the workspace ID so another workspace's cached data never shows up. */
export function evalKeys(workspaceId: string) {
  return {
    sets: ['workspace', workspaceId, 'eval-sets'] as const,
    runs: ['workspace', workspaceId, 'eval-runs'] as const,
    candidates: ['workspace', workspaceId, 'eval-candidates'] as const,
    documentTitles: ['workspace', workspaceId, 'documents', 'titles'] as const,
  };
}
