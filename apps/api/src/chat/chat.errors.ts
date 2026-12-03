import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../common/domain-error.js';

export class ChatNotConfiguredError extends DomainError {
  override readonly name = 'ChatNotConfiguredError';
  readonly status = HttpStatus.SERVICE_UNAVAILABLE;
  readonly code = 'CHAT_NOT_CONFIGURED';

  constructor() {
    super("Answers aren't configured. Ask an administrator to set them up.");
  }
}

/** Missing, or someone else's: conversations are private, so both look the same. */
export class ConversationNotFoundError extends DomainError {
  override readonly name = 'ConversationNotFoundError';
  readonly status = HttpStatus.NOT_FOUND;
  readonly code = 'CONVERSATION_NOT_FOUND';

  constructor() {
    super('Conversation not found');
  }
}

/** Missing, a question rather than an answer, or someone else's: all look the same. */
export class MessageNotFoundError extends DomainError {
  override readonly name = 'MessageNotFoundError';
  readonly status = HttpStatus.NOT_FOUND;
  readonly code = 'MESSAGE_NOT_FOUND';

  constructor() {
    super('Answer not found');
  }
}
