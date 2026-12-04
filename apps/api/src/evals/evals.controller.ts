import type { EndpointResponse, ValidatedInput } from '@evidence/shared';
import { capabilities, evalEndpoints } from '@evidence/shared';
import { Controller, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';
import { actorOf } from '../documents/actor.js';
import { EvalsService } from './evals.service.js';

type Response<K extends keyof typeof evalEndpoints> = EndpointResponse<(typeof evalEndpoints)[K]>;
type Input<K extends keyof typeof evalEndpoints> = ValidatedInput<(typeof evalEndpoints)[K]>;

/** Eval sets are for admins and owners (the `evals.run` capability). */
@ApiTags('evals')
@ApiCookieAuth()
@Roles(capabilities['evals.run'].minRole)
@Controller()
export class EvalsController {
  constructor(private readonly evals: EvalsService) {}

  @Endpoint(evalEndpoints.listSets)
  listSets(@Input() { query }: Input<'listSets'>): Promise<Response<'listSets'>> {
    return this.evals.listSets(query.limit, query.cursor);
  }

  @Endpoint(evalEndpoints.importSet)
  importSet(
    @Req() request: AuthenticatedRequest,
    @Input() { body }: Input<'importSet'>,
  ): Promise<Response<'importSet'>> {
    return this.evals.importSet(actorOf(request), body);
  }

  @Endpoint(evalEndpoints.exportSet)
  exportSet(@Input() { params }: Input<'exportSet'>): Promise<Response<'exportSet'>> {
    return this.evals.exportSet(params.evalSetId);
  }

  @Endpoint(evalEndpoints.listCases)
  listCases(@Input() { params, query }: Input<'listCases'>): Promise<Response<'listCases'>> {
    return this.evals.listCases(params.evalSetId, query);
  }

  @Endpoint(evalEndpoints.deleteSet)
  async deleteSet(@Input() { params }: Input<'deleteSet'>): Promise<Response<'deleteSet'>> {
    await this.evals.deleteSet(params.evalSetId);
    return { deleted: true };
  }
}
