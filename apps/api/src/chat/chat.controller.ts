import type { ServerResponse } from 'node:http';
import type { ValidatedInput } from '@evidence/shared';
import { capabilities, chatEndpoints } from '@evidence/shared';
import { Controller, Req, Res } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';
import { RateLimit } from '../rate-limit/rate-limit.guard.js';
import { actorOf } from '../documents/actor.js';
import { ChatService } from './chat.service.js';

@ApiTags('chat')
@ApiCookieAuth()
@Roles(capabilities.ask.minRole)
@Controller()
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  /** Errors before the stream starts are JSON; the answer itself streams once saved. */
  @Endpoint(chatEndpoints.send)
  @RateLimit('chat')
  send(
    @Req() request: AuthenticatedRequest,
    @Res() response: ServerResponse,
    @Input() { body }: ValidatedInput<typeof chatEndpoints.send>,
  ): Promise<void> {
    return this.chat.start(actorOf(request), body, response);
  }
}
