import type { SessionData, WorkspaceRole } from '@evidence/shared';
import type { TenantRequest } from '../../tenancy/tenant-transaction.interceptor.js';

/** What AuthGuard attaches to a request it lets through. */
export interface AuthenticatedRequest extends TenantRequest {
  headers: Record<string, string | string[] | undefined>;
  /** The session from Better Auth's get-session (see buildSessionData). */
  auth?: SessionData;
  /** The caller's role in the active workspace, when one is active. */
  membershipRole?: WorkspaceRole;
}
