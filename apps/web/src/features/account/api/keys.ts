/** Account data isn't tied to a workspace, so its query keys start with 'account'. */
export const accountKeys = {
  linkedAccounts: ['account', 'linked-accounts'] as const,
  sessions: ['account', 'sessions'] as const,
};
