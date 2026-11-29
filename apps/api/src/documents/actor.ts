import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { MissingTenantContextError } from '../tenancy/tenant-db.js';

/** Who is acting, from the request's tenant context. */
export interface Actor {
  tenantId: string;
  userId: string;
}

export function actorOf(request: AuthenticatedRequest): Actor {
  const context = request.tenantContext;
  if (!context?.userId) throw new MissingTenantContextError();
  return { tenantId: context.tenantId, userId: context.userId };
}
