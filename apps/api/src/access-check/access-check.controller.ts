import type { EndpointResponse, ValidatedInput } from '@evidence/shared';
import { accessCheckEndpoints, capabilities, hasAtLeastRole } from '@evidence/shared';
import { Controller, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { InsufficientRoleError } from '../auth/guards/roles.guard.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';
import { MissingTenantContextError } from '../tenancy/tenant-db.js';

/**
 * The Access page's "Try it": checks the caller's role in the active workspace against a
 * capability's minimum role, exactly as RolesGuard does for the real endpoints, and performs
 * nothing. Open to any member; it reveals only whether their own role is enough.
 */
@ApiTags('access')
@ApiCookieAuth()
@Controller()
export class AccessCheckController {
  @Endpoint(accessCheckEndpoints.check)
  check(
    @Input() { params }: ValidatedInput<typeof accessCheckEndpoints.check>,
    @Req() request: AuthenticatedRequest,
  ): EndpointResponse<typeof accessCheckEndpoints.check> {
    const role = request.membershipRole;
    if (!role) throw new MissingTenantContextError();
    const minimum = capabilities[params.capability].minRole;
    if (!hasAtLeastRole(role, minimum)) throw new InsufficientRoleError(minimum);
    return { capability: params.capability, allowed: true };
  }
}
