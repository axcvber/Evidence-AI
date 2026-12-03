/**
 * Principals: who a document is shared with, encoded as strings so they can be copied onto
 * every chunk (`chunks.allowed_principals`) and matched with one indexed array overlap in the
 * retrieval SQL. A caller can read a chunk when the principals they hold overlap its list.
 */
export const PRINCIPAL_WORKSPACE = 'workspace';

export const groupPrincipal = (groupId: string) => `group:${groupId}`;
export const userPrincipal = (userId: string) => `user:${userId}`;

/** One row of a document's ACL, as stored in `document_acl`. */
export type AclEntry =
  | { principalType: 'workspace' }
  | { principalType: 'group'; groupId: string }
  | { principalType: 'user'; userId: string };

/** The ACL rows for a sharing choice (see `documentSharingSchema`), without duplicates. */
export function sharingToAcl(
  sharing:
    | { type: 'workspace' }
    | { type: 'restricted'; groupIds: readonly string[]; userIds: readonly string[] },
): AclEntry[] {
  if (sharing.type === 'workspace') return [{ principalType: 'workspace' }];
  return [
    ...[...new Set(sharing.groupIds)].map((groupId) => ({
      principalType: 'group' as const,
      groupId,
    })),
    ...[...new Set(sharing.userIds)].map((userId) => ({ principalType: 'user' as const, userId })),
  ];
}

/** The `allowed_principals` copied onto each chunk of a document. Empty means nobody. */
export function aclToPrincipals(entries: readonly AclEntry[]): string[] {
  const principals = entries.map((entry) => {
    switch (entry.principalType) {
      case 'workspace':
        return PRINCIPAL_WORKSPACE;
      case 'group':
        return groupPrincipal(entry.groupId);
      case 'user':
        return userPrincipal(entry.userId);
    }
  });
  return [...new Set(principals)].sort();
}

/**
 * Everything a member of the current workspace holds: the workspace itself, themselves and
 * their groups. Callers must only pass a user who is a member of the workspace being searched.
 */
export function principalsForUser(user: { userId: string; groupIds: readonly string[] }): string[] {
  return [PRINCIPAL_WORKSPACE, userPrincipal(user.userId), ...user.groupIds.map(groupPrincipal)];
}
