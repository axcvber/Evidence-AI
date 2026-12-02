import type { EndpointResponse, ValidatedInput } from '@evidence/shared';
import { capabilities, workspaceSettingsEndpoints } from '@evidence/shared';
import { Controller, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';
import { actorOf } from '../documents/actor.js';
import { WorkspaceSettingsService } from './workspace-settings.service.js';

type Response<K extends keyof typeof workspaceSettingsEndpoints> = EndpointResponse<
  (typeof workspaceSettingsEndpoints)[K]
>;

/** Every member sees which model answers; admins and owners choose it (`workspace.model`). */
@ApiTags('workspace')
@ApiCookieAuth()
@Roles('viewer')
@Controller()
export class WorkspaceSettingsController {
  constructor(private readonly settings: WorkspaceSettingsService) {}

  @Endpoint(workspaceSettingsEndpoints.get)
  get(@Req() request: AuthenticatedRequest): Promise<Response<'get'>> {
    return this.settings.get(actorOf(request).tenantId);
  }

  @Endpoint(workspaceSettingsEndpoints.update)
  @Roles(capabilities['workspace.model'].minRole)
  update(
    @Req() request: AuthenticatedRequest,
    @Input() { body }: ValidatedInput<typeof workspaceSettingsEndpoints.update>,
  ): Promise<Response<'update'>> {
    return this.settings.setChatModel(actorOf(request).tenantId, body.chatModel);
  }
}
