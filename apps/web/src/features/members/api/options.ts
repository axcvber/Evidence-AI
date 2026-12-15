import { queryOptions } from '@tanstack/react-query';
import { authClient } from '@/lib/auth-client';
import { memberKeys } from './keys';

/** Better Auth's `fetchOptions`: none in the browser; on the server, `serverAuthFetchOptions()`. */
type AuthFetchOptions = { baseURL: string; headers: Record<string, string> } | undefined;

/**
 * The workspace's members and invitations, from Better Auth's organization plugin. Better Auth
 * runs its own permission checks: any member may read the list.
 */
export function workspaceMembersOptions(workspaceId: string, fetchOptions?: AuthFetchOptions) {
  return queryOptions({
    queryKey: memberKeys(workspaceId).all,
    queryFn: async () => {
      const { data, error } = await authClient.organization.getFullOrganization({
        query: { organizationId: workspaceId },
        fetchOptions,
      });
      if (error) throw new Error(error.message ?? 'Could not load the members');
      return data;
    },
  });
}
