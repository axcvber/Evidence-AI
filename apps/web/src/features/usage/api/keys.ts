/** Query keys start with the workspace ID so another workspace's cached data never shows up. */
export function usageKeys(workspaceId: string) {
  /** Every usage query starts with this key (invalidated after each answer). */
  const all = ['workspace', workspaceId, 'usage'] as const;
  return {
    all,
    report: (month: string | undefined) => [...all, 'report', month ?? 'current'] as const,
    mine: [...all, 'mine'] as const,
  };
}
