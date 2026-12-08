import type { DevMockName, EndpointResponse, ValidatedInput } from '@evidence/shared';
import { capabilities, devMockCapabilities, devMocks, WorkspaceRole } from '@evidence/shared';
import { Controller, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';

/** The minimum role comes from the shared capability list, so UI and API can't drift apart. */
const minRole = (name: DevMockName): WorkspaceRole =>
  capabilities[devMockCapabilities[name]].minRole;

type Response<N extends DevMockName> = EndpointResponse<(typeof devMocks)[N]>;

/**
 * Canned stand-ins for features from later phases, protected by the real @Roles so each role's
 * pages can be tried now. Only registered outside production (see DEV_MOCKS_ENABLED).
 */
@ApiTags('dev-mocks')
@ApiCookieAuth()
@Controller()
export class DevMocksController {
  @Endpoint(devMocks.inviteMember)
  @Roles(minRole('inviteMember'))
  inviteMember(
    @Input() { body }: ValidatedInput<typeof devMocks.inviteMember>,
  ): Response<'inviteMember'> {
    return { wouldInvite: body.email };
  }

  @Endpoint(devMocks.createGroup)
  @Roles(minRole('createGroup'))
  createGroup(
    @Input() { body }: ValidatedInput<typeof devMocks.createGroup>,
  ): Response<'createGroup'> {
    return { id: crypto.randomUUID(), name: body.name };
  }

  @Endpoint(devMocks.usage)
  @Roles(minRole('usage'))
  usage(): Response<'usage'> {
    return { questions: 1284, tokens: 2_310_455, costUsd: 18.42, monthlyLimitUsd: 50 };
  }

  @Endpoint(devMocks.deleteWorkspace)
  @Roles(minRole('deleteWorkspace'))
  deleteWorkspace(@Req() request: AuthenticatedRequest): Response<'deleteWorkspace'> {
    return { wouldDelete: request.tenantContext?.tenantId ?? 'unknown' };
  }
}
