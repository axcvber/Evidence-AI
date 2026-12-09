import type { EndpointResponse, ValidatedInput } from '@evidence/shared';
import { capabilities, evalEndpoints } from '@evidence/shared';
import { Controller, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';
import { actorOf } from '../documents/actor.js';
import { EvalCandidatesService } from './eval-candidates.service.js';
import { EvalRunsService } from './eval-runs.service.js';
import { EvalsService } from './evals.service.js';

type Response<K extends keyof typeof evalEndpoints> = EndpointResponse<(typeof evalEndpoints)[K]>;
type Input<K extends keyof typeof evalEndpoints> = ValidatedInput<(typeof evalEndpoints)[K]>;

/** Eval sets are for admins and owners (the `evals.run` capability). */
@ApiTags('evals')
@ApiCookieAuth()
@Roles(capabilities['evals.run'].minRole)
@Controller()
export class EvalsController {
  constructor(
    private readonly evals: EvalsService,
    private readonly runs: EvalRunsService,
    private readonly candidates: EvalCandidatesService,
  ) {}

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

  @Endpoint(evalEndpoints.addCase)
  addCase(
    @Req() request: AuthenticatedRequest,
    @Input() { params, body }: Input<'addCase'>,
  ): Promise<Response<'addCase'>> {
    return this.evals.addCase(actorOf(request), params.evalSetId, body);
  }

  @Endpoint(evalEndpoints.listCandidates)
  listCandidates(
    @Req() request: AuthenticatedRequest,
    @Input() { query }: Input<'listCandidates'>,
  ): Promise<Response<'listCandidates'>> {
    return this.candidates.list(actorOf(request), query);
  }

  @Endpoint(evalEndpoints.dismissCandidate)
  dismissCandidate(
    @Req() request: AuthenticatedRequest,
    @Input() { params }: Input<'dismissCandidate'>,
  ): Promise<Response<'dismissCandidate'>> {
    return this.candidates.dismiss(actorOf(request), params.evalCandidateId);
  }

  @Endpoint(evalEndpoints.startRun)
  startRun(
    @Req() request: AuthenticatedRequest,
    @Input() { params, body }: Input<'startRun'>,
  ): Promise<Response<'startRun'>> {
    return this.runs.startRun(actorOf(request), params.evalSetId, body);
  }

  @Endpoint(evalEndpoints.listRuns)
  listRuns(@Input() { query }: Input<'listRuns'>): Promise<Response<'listRuns'>> {
    return this.runs.listRuns(query);
  }

  // Before getRun: `/eval-runs/compare` would otherwise match `/eval-runs/:evalRunId`.
  @Endpoint(evalEndpoints.compareRuns)
  compareRuns(@Input() { query }: Input<'compareRuns'>): Promise<Response<'compareRuns'>> {
    return this.runs.compareRuns(query.base, query.target);
  }

  @Endpoint(evalEndpoints.deleteRun)
  async deleteRun(@Input() { params }: Input<'deleteRun'>): Promise<Response<'deleteRun'>> {
    await this.runs.deleteRun(params.evalRunId);
    return { deleted: true };
  }

  @Endpoint(evalEndpoints.getRun)
  getRun(@Input() { params }: Input<'getRun'>): Promise<Response<'getRun'>> {
    return this.runs.getRun(params.evalRunId);
  }

  @Endpoint(evalEndpoints.listResults)
  listResults(
    @Req() request: AuthenticatedRequest,
    @Input() { params, query }: Input<'listResults'>,
  ): Promise<Response<'listResults'>> {
    return this.runs.listResults(actorOf(request), params.evalRunId, query);
  }

  @Endpoint(evalEndpoints.deleteSet)
  async deleteSet(@Input() { params }: Input<'deleteSet'>): Promise<Response<'deleteSet'>> {
    await this.evals.deleteSet(params.evalSetId);
    return { deleted: true };
  }
}
