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

/** Only an answer its author gave a thumbs-down can be shared for evals. */
export class NotDownvotedError extends DomainError {
  override readonly name = 'NotDownvotedError';
  readonly status = HttpStatus.BAD_REQUEST;
  readonly code = 'NOT_DOWNVOTED';

  constructor() {
    super('Give the answer a thumbs-down before sharing it');
  }
}

export class AlreadySharedError extends DomainError {
  override readonly name = 'AlreadySharedError';
  readonly status = HttpStatus.CONFLICT;
  readonly code = 'ALREADY_SHARED';

  constructor() {
    super('This answer is already shared with the admins');
  }
}
