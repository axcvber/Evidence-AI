import type { EndpointResponse, ValidatedInput } from '@evidence/shared';
import { capabilities, collectionEndpoints } from '@evidence/shared';
import { Controller, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';
import { CollectionsService } from './collections.service.js';
import { actorOf } from './actor.js';

type Response<K extends keyof typeof collectionEndpoints> = EndpointResponse<
  (typeof collectionEndpoints)[K]
>;
type Input<K extends keyof typeof collectionEndpoints> = ValidatedInput<
  (typeof collectionEndpoints)[K]
>;

/** Members who can read documents see collections; those who can upload create them. */
@ApiTags('collections')
@ApiCookieAuth()
@Roles(capabilities['documents.read'].minRole)
@Controller()
export class CollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @Endpoint(collectionEndpoints.list)
  list(@Input() { query }: Input<'list'>): Promise<Response<'list'>> {
    return this.collections.list(query.limit, query.cursor);
  }

  @Endpoint(collectionEndpoints.update)
  @Roles(capabilities['documents.upload'].minRole)
  update(@Input() { params, body }: Input<'update'>): Promise<Response<'update'>> {
    return this.collections.rename(params.collectionId, body.name);
  }

  @Endpoint(collectionEndpoints.delete)
  @Roles(capabilities['documents.upload'].minRole)
  async delete(@Input() { params }: Input<'delete'>): Promise<Response<'delete'>> {
    await this.collections.delete(params.collectionId);
    return { deleted: true };
  }

  @Endpoint(collectionEndpoints.create)
  @Roles(capabilities['documents.upload'].minRole)
  create(
    @Req() request: AuthenticatedRequest,
    @Input() { body }: Input<'create'>,
  ): Promise<Response<'create'>> {
    const actor = actorOf(request);
    return this.collections.create(actor.tenantId, actor.userId, body);
  }
}
