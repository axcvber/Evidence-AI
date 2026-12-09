import type { EndpointResponse, ValidatedInput } from '@evidence/shared';
import { capabilities, conversationEndpoints } from '@evidence/shared';
import { Controller, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';
import { actorOf } from '../documents/actor.js';
import { ConversationsService } from './conversations.service.js';

type Response<K extends keyof typeof conversationEndpoints> = EndpointResponse<
  (typeof conversationEndpoints)[K]
>;
type Input<K extends keyof typeof conversationEndpoints> = ValidatedInput<
  (typeof conversationEndpoints)[K]
>;

/** Your own conversations and ratings; nobody else's, whatever their role. */
@ApiTags('conversations')
@ApiCookieAuth()
@Roles(capabilities.ask.minRole)
@Controller()
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Endpoint(conversationEndpoints.list)
  list(@Input() { query }: Input<'list'>): Promise<Response<'list'>> {
    return this.conversations.list(query);
  }

  @Endpoint(conversationEndpoints.get)
  get(
    @Req() request: AuthenticatedRequest,
    @Input() { params }: Input<'get'>,
  ): Promise<Response<'get'>> {
    return this.conversations.get(actorOf(request), params.conversationId);
  }

  @Endpoint(conversationEndpoints.delete)
  async delete(@Input() { params }: Input<'delete'>): Promise<Response<'delete'>> {
    await this.conversations.delete(params.conversationId);
    return { deleted: true };
  }

  @Endpoint(conversationEndpoints.putFeedback)
  putFeedback(
    @Req() request: AuthenticatedRequest,
    @Input() { params, body }: Input<'putFeedback'>,
  ): Promise<Response<'putFeedback'>> {
    return this.conversations.rate(actorOf(request), params.messageId, body);
  }

  @Endpoint(conversationEndpoints.shareForEvals)
  async shareForEvals(
    @Req() request: AuthenticatedRequest,
    @Input() { params }: Input<'shareForEvals'>,
  ): Promise<Response<'shareForEvals'>> {
    await this.conversations.shareForEvals(actorOf(request), params.messageId);
    return { shared: true };
  }

  @Endpoint(conversationEndpoints.deleteFeedback)
  async deleteFeedback(
    @Input() { params }: Input<'deleteFeedback'>,
  ): Promise<Response<'deleteFeedback'>> {
    await this.conversations.unrate(params.messageId);
    return { deleted: true };
  }
}
