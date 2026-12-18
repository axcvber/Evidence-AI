import { z } from 'zod';

const conversationIdSchema = z.uuid();

/**
 * Whether `?c=` holds a conversation id at all. A malformed one can't name a conversation, so
 * the page treats it like a missing one instead of asking the API (which refuses it as invalid).
 */
export function isConversationId(value: string): boolean {
  return conversationIdSchema.safeParse(value).success;
}
