import { z } from 'zod';
import { chatModelIdSchema } from '../models.js';
import { cursorPageSchema, cursorQuerySchema } from './common.js';
import { defineEndpoint } from './define.js';

/** The answer when the documents the asker can read don't answer the question. */
export const NOT_FOUND_ANSWER = "I couldn't find this in the documents you can access.";

export const MAX_CHAT_MESSAGE_LENGTH = 2000;

export const answerStatuses = ['answered', 'not_found', 'failed', 'stopped'] as const;
export const answerStatusSchema = z.enum(answerStatuses);
export type AnswerStatus = z.output<typeof answerStatusSchema>;

/**
 * What the check found for one `[n]` in an answer: the source backs the sentence, backs part of
 * it, doesn't back it, doesn't exist, or couldn't be checked (the checker failed).
 */
export const citationVerdicts = [
  'supported',
  'partial',
  'unsupported',
  'invalid_source',
  'unverified',
] as const;
export const citationVerdictSchema = z.enum(citationVerdicts);
export type CitationVerdict = z.output<typeof citationVerdictSchema>;

/** Whether an answer's citations were checked: none to check, checked, or the check failed. */
export const citationChecks = ['not_needed', 'verified', 'failed'] as const;
export const citationCheckSchema = z.enum(citationChecks);
export type CitationCheck = z.output<typeof citationCheckSchema>;

/** A thumb on an answer; a thumbs-down can say why. */
export const feedbackRatings = ['up', 'down'] as const;
export const feedbackRatingSchema = z.enum(feedbackRatings);
export type FeedbackRating = z.output<typeof feedbackRatingSchema>;

export const feedbackReasons = ['wrong', 'incomplete', 'bad_source', 'other'] as const;
export const feedbackReasonSchema = z.enum(feedbackReasons);
export type FeedbackReason = z.output<typeof feedbackReasonSchema>;

export const MAX_FEEDBACK_COMMENT_LENGTH = 1000;

/** One `[n]` in the answer and the sentence it belongs to (`[start, end)` in the text). */
export const chatCitationSchema = z.object({
  n: z.number().int().min(1),
  sentenceStart: z.number().int().min(0),
  sentenceEnd: z.number().int().min(0),
  verdict: citationVerdictSchema,
});
export type ChatCitation = z.output<typeof chatCitationSchema>;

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

export const chatStages = ['rewriting', 'searching', 'answering', 'verifying'] as const;
export type ChatStage = (typeof chatStages)[number];

// The parts of the AI SDK UI message stream that POST /chat adds to the text (useChat reads
// them as `data-status` and `data-sources` parts and as message metadata).
export const chatDataPartSchemas = {
  /** Transient progress: before the answer text, and while its citations are checked. */
  status: z.object({ stage: z.enum(chatStages) }),
  /** The numbered sources, sent before the text. */
  sources: z.object({ sources: z.array(chatSourceSchema) }),
  /** Each citation's verdict, after the text and before `finish`. */
  citations: z.object({ citations: z.array(chatCitationSchema) }),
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
  citationCheck: citationCheckSchema.optional(),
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
        'Server-Sent Events in the AI SDK UI message stream protocol: start (metadata: conversationId, messageId), data-status, data-sources, text deltas, data-citations, finish (metadata: status, model, fellBack, citationCheck)',
      ),
    stream: 'ui-message',
  }),
};

/** A source of a saved answer; one the asker can no longer read (or that was deleted) is only its number. */
export const storedChatSourceSchema = z.discriminatedUnion('available', [
  chatSourceSchema.extend({ available: z.literal(true) }),
  z.object({ n: z.number().int().min(1), available: z.literal(false) }),
]);
export type StoredChatSource = z.output<typeof storedChatSourceSchema>;

export const messageFeedbackSchema = z.object({
  rating: feedbackRatingSchema,
  reason: feedbackReasonSchema.nullable(),
  comment: z.string().nullable(),
});
export type MessageFeedback = z.output<typeof messageFeedbackSchema>;

export const conversationSummarySchema = z.object({
  id: z.uuid(),
  title: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ConversationSummary = z.output<typeof conversationSummarySchema>;

export const conversationMessageSchema = z.object({
  id: z.uuid(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  /** Assistant messages only. */
  status: answerStatusSchema.nullable(),
  /** A catalogue id when saved; models can leave the catalogue later, so any string. */
  model: z.string().nullable(),
  fellBack: z.boolean(),
  citationCheck: citationCheckSchema.nullable(),
  sources: z.array(storedChatSourceSchema),
  citations: z.array(chatCitationSchema),
  feedback: messageFeedbackSchema.nullable(),
  /** The author shared this answer with the workspace's admins for evals (it stays shared). */
  sharedForEvals: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type ConversationMessage = z.output<typeof conversationMessageSchema>;

export const conversationDetailSchema = conversationSummarySchema.extend({
  messages: z.array(conversationMessageSchema),
});
export type ConversationDetail = z.output<typeof conversationDetailSchema>;

const conversationParams = z.object({ conversationId: z.uuid() });
const messageParams = z.object({ messageId: z.uuid() });

export const feedbackBodySchema = z
  .object({
    rating: feedbackRatingSchema,
    reason: feedbackReasonSchema.optional(),
    comment: z.string().trim().max(MAX_FEEDBACK_COMMENT_LENGTH).optional(),
  })
  .refine((body) => body.rating === 'down' || (!body.reason && !body.comment), {
    message: 'Only a thumbs-down takes a reason or comment',
    path: ['reason'],
  });

export const conversationEndpoints = {
  list: defineEndpoint({
    method: 'GET',
    path: '/conversations',
    summary:
      'List your conversations, most recently active first; `q` searches titles and messages',
    query: cursorQuerySchema.extend({ q: z.string().trim().max(200).optional() }),
    response: cursorPageSchema(conversationSummarySchema),
  }),
  get: defineEndpoint({
    method: 'GET',
    path: '/conversations/:conversationId',
    summary: 'Get one of your conversations with its messages, sources, citations and feedback',
    params: conversationParams,
    response: conversationDetailSchema,
  }),
  delete: defineEndpoint({
    method: 'DELETE',
    path: '/conversations/:conversationId',
    summary: 'Delete one of your conversations, its messages and their feedback',
    params: conversationParams,
    response: z.object({ deleted: z.literal(true) }),
  }),
  putFeedback: defineEndpoint({
    method: 'PUT',
    path: '/messages/:messageId/feedback',
    summary: 'Rate one of your answers (replaces any earlier rating)',
    params: messageParams,
    body: feedbackBodySchema,
    response: messageFeedbackSchema,
  }),
  shareForEvals: defineEndpoint({
    method: 'POST',
    path: '/messages/:messageId/share-for-evals',
    summary:
      "Share one of your downvoted answers with the workspace's admins, to add to an eval set",
    params: messageParams,
    response: z.object({ shared: z.literal(true) }),
    status: 201,
  }),
  deleteFeedback: defineEndpoint({
    method: 'DELETE',
    path: '/messages/:messageId/feedback',
    summary: 'Remove your rating of an answer',
    params: messageParams,
    response: z.object({ deleted: z.literal(true) }),
  }),
};
