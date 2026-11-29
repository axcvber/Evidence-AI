import type { EndpointResponse, ValidatedInput } from '@evidence/shared';
import { capabilities, documentEndpoints } from '@evidence/shared';
import { Controller, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';
import { actorOf } from './actor.js';
import { DocumentsService } from './documents.service.js';

type Response<K extends keyof typeof documentEndpoints> = EndpointResponse<
  (typeof documentEndpoints)[K]
>;
type Input<K extends keyof typeof documentEndpoints> = ValidatedInput<
  (typeof documentEndpoints)[K]
>;

/** Uploading needs the `documents.upload` capability (editors and above). */
@ApiTags('documents')
@ApiCookieAuth()
@Roles(capabilities['documents.upload'].minRole)
@Controller()
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Endpoint(documentEndpoints.initiateUpload)
  initiateUpload(
    @Req() request: AuthenticatedRequest,
    @Input() { body }: Input<'initiateUpload'>,
  ): Promise<Response<'initiateUpload'>> {
    return this.documents.initiateUpload(actorOf(request), body);
  }

  @Endpoint(documentEndpoints.create)
  create(
    @Req() request: AuthenticatedRequest,
    @Input() { body }: Input<'create'>,
  ): Promise<Response<'create'>> {
    return this.documents.create(actorOf(request), body);
  }
}
