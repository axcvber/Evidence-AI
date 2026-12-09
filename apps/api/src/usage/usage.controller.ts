import type { EndpointResponse, ValidatedInput } from '@evidence/shared';
import { capabilities, usageEndpoints } from '@evidence/shared';
import { Controller, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';
import { actorOf } from '../documents/actor.js';
import { UsageService } from './usage.service.js';

type Response<K extends keyof typeof usageEndpoints> = EndpointResponse<(typeof usageEndpoints)[K]>;

/** The Usage page (admins, `usage.view`) and every member's own spend (the Ask page's warning). */
@ApiTags('usage')
@ApiCookieAuth()
@Controller()
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  @Endpoint(usageEndpoints.report)
  @Roles(capabilities['usage.view'].minRole)
  report(
    @Input() { query }: ValidatedInput<typeof usageEndpoints.report>,
  ): Promise<Response<'report'>> {
    return this.usage.report(query.month);
  }

  @Endpoint(usageEndpoints.mine)
  mine(@Req() request: AuthenticatedRequest): Promise<Response<'mine'>> {
    return this.usage.mine(actorOf(request).userId);
  }
}
