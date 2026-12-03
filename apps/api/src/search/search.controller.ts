import type { EndpointResponse, ValidatedInput } from '@evidence/shared';
import { capabilities, searchEndpoints } from '@evidence/shared';
import { Controller, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';
import { RateLimit } from '../rate-limit/rate-limit.guard.js';
import { actorOf } from '../documents/actor.js';
import { SearchService } from './search.service.js';

@ApiTags('search')
@ApiCookieAuth()
@Roles(capabilities.search.minRole)
@Controller()
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Endpoint(searchEndpoints.search)
  @RateLimit('search')
  retrieve(
    @Req() request: AuthenticatedRequest,
    @Input() { body }: ValidatedInput<typeof searchEndpoints.search>,
  ): Promise<EndpointResponse<typeof searchEndpoints.search>> {
    return this.search.retrieve(actorOf(request), body);
  }
}
