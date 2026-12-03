import { z } from 'zod';
import { chatModelIdSchema } from '../models.js';
import { defineEndpoint } from './define.js';

/** The answer when the documents the asker can read don't answer the question. */
export const NOT_FOUND_ANSWER = "I couldn't find this in the documents you can access.";

export const MAX_CHAT_MESSAGE_LENGTH = 2000;

export const answerStatuses = ['answered', 'not_found', 'failed', 'stopped'] as const;
export const answerStatusSchema = z.enum(answerStatuses);
export type AnswerStatus = z.output<typeof answerStatusSchema>;

/** A numbered source of an answer: citation `[n]` refers to it. */
export const chatSourceSchema = z.object({
  n: z.number().int().min(1),
  chunkId: z.uuid(),
  documentId: z.uuid(),
  versionId: z.uuid(),
  chunkIndex: z.number().int().min(0),
  documentTitle: z.string(),
  headingPath: z.array(z.string()),
  pageStart: z.number().int().nullable(),
  pageEnd: z.number().int().nullable(),
  /** The start of the passage, for previews. */
  excerpt: z.string(),
});
export type ChatSource = z.output<typeof chatSourceSchema>;

export const chatStages = ['rewriting', 'searching', 'answering'] as const;

// The parts of the AI SDK UI message stream that POST /chat adds to the text (useChat reads
// them as `data-status` and `data-sources` parts and as message metadata).
export const chatDataPartSchemas = {
  /** Transient progress, before the answer text starts. */
  status: z.object({ stage: z.enum(chatStages) }),
  /** The numbered sources, sent before the text. */
  sources: z.object({ sources: z.array(chatSourceSchema) }),
};
export type ChatDataParts = {
  [K in keyof typeof chatDataPartSchemas]: z.output<(typeof chatDataPartSchemas)[K]>;
};

/** Metadata of the assistant message: ids at the start, the outcome at the end. */
export const chatMessageMetadataSchema = z.object({
  conversationId: z.uuid(),
  messageId: z.uuid(),
  status: answerStatusSchema.optional(),
  /** The model that answered (a fallback when the chosen one was down). */
  model: chatModelIdSchema.optional(),
  fellBack: z.boolean().optional(),
});
export type ChatMessageMetadata = z.output<typeof chatMessageMetadataSchema>;

export const chatEndpoints = {
  send: defineEndpoint({
    method: 'POST',
    path: '/chat',
    summary:
      'Ask a question; streams a cited answer (AI SDK UI message stream) from the passages you can read',
    body: z.object({
      /** Omit to start a new conversation. */
      conversationId: z.uuid().optional(),
      message: z.string().trim().min(1, 'Enter a question').max(MAX_CHAT_MESSAGE_LENGTH),
      collectionIds: z.array(z.uuid()).max(20).optional(),
    }),
    response: z
      .string()
      .describe(
        'Server-Sent Events in the AI SDK UI message stream protocol: start (metadata: conversationId, messageId), data-status, data-sources, text deltas, finish (metadata: status, model, fellBack)',
      ),
    stream: 'ui-message',
  }),
};
