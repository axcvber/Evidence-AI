import type { EndpointResponse, ValidatedInput } from '@evidence/shared';
import { capabilities, documentEndpoints } from '@evidence/shared';
import { Controller, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';
import { actorOf } from './actor.js';
import { DocumentQueriesService } from './document-queries.service.js';
import { DocumentsService } from './documents.service.js';

type Response<K extends keyof typeof documentEndpoints> = EndpointResponse<
  (typeof documentEndpoints)[K]
>;
type Input<K extends keyof typeof documentEndpoints> = ValidatedInput<
  (typeof documentEndpoints)[K]
>;

const UPLOAD = capabilities['documents.upload'].minRole;
const DELETE = capabilities['documents.delete'].minRole;
const SHARE = capabilities['documents.share'].minRole;

/**
 * Members read documents shared with them; editors and above upload (documents and new
 * versions), retry, change sharing and delete (`documents.upload`, `documents.share`,
 * `documents.delete`). A document the caller can't read is a 404.
 */
@ApiTags('documents')
@ApiCookieAuth()
@Roles(capabilities['documents.read'].minRole)
@Controller()
export class DocumentsController {
  constructor(
    private readonly documents: DocumentsService,
    private readonly queries: DocumentQueriesService,
  ) {}

  @Endpoint(documentEndpoints.list)
  list(
    @Req() request: AuthenticatedRequest,
    @Input() { query }: Input<'list'>,
  ): Promise<Response<'list'>> {
    return this.queries.list(actorOf(request), query);
  }

  @Endpoint(documentEndpoints.get)
  get(
    @Req() request: AuthenticatedRequest,
    @Input() { params }: Input<'get'>,
  ): Promise<Response<'get'>> {
    return this.queries.get(actorOf(request), params.documentId);
  }

  @Endpoint(documentEndpoints.listChunks)
  listChunks(
    @Req() request: AuthenticatedRequest,
    @Input() { params, query }: Input<'listChunks'>,
  ): Promise<Response<'listChunks'>> {
    return this.queries.chunks(actorOf(request), params.documentId, query);
  }

  @Endpoint(documentEndpoints.initiateUpload)
  @Roles(UPLOAD)
  initiateUpload(
    @Req() request: AuthenticatedRequest,
    @Input() { body }: Input<'initiateUpload'>,
  ): Promise<Response<'initiateUpload'>> {
    return this.documents.initiateUpload(actorOf(request), body);
  }

  @Endpoint(documentEndpoints.create)
  @Roles(UPLOAD)
  create(
    @Req() request: AuthenticatedRequest,
    @Input() { body }: Input<'create'>,
  ): Promise<Response<'create'>> {
    return this.documents.create(actorOf(request), body);
  }

  @Endpoint(documentEndpoints.createVersion)
  @Roles(UPLOAD)
  createVersion(
    @Req() request: AuthenticatedRequest,
    @Input() { params, body }: Input<'createVersion'>,
  ): Promise<Response<'createVersion'>> {
    return this.documents.createVersion(actorOf(request), params.documentId, body);
  }

  @Endpoint(documentEndpoints.retry)
  @Roles(UPLOAD)
  retry(
    @Req() request: AuthenticatedRequest,
    @Input() { params }: Input<'retry'>,
  ): Promise<Response<'retry'>> {
    return this.documents.retry(actorOf(request), params.documentId);
  }

  @Endpoint(documentEndpoints.updateSharing)
  @Roles(SHARE)
  updateSharing(
    @Req() request: AuthenticatedRequest,
    @Input() { params, body }: Input<'updateSharing'>,
  ): Promise<Response<'updateSharing'>> {
    return this.documents.updateSharing(actorOf(request), params.documentId, body);
  }

  @Endpoint(documentEndpoints.delete)
  @Roles(DELETE)
  async delete(
    @Req() request: AuthenticatedRequest,
    @Input() { params }: Input<'delete'>,
  ): Promise<Response<'delete'>> {
    await this.documents.delete(actorOf(request), params.documentId);
    return { deleted: true };
  }
}
