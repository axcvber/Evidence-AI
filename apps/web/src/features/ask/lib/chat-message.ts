import type {
  ChatCitation,
  ChatDataParts,
  ChatMessageMetadata,
  ChatSource,
  ConversationDetail,
  MessageFeedback,
  StoredChatSource,
} from '@evidence/shared';
import type { UIMessage } from 'ai';

/** A source as the page shows it: from the stream (always readable) or from a saved answer. */
export type AnswerSource =
  (ChatSource & { available?: true }) | Extract<StoredChatSource, { available: false }>;

/**
 * Metadata the page adds to saved messages it loads: when they were written, their feedback,
 * and whether it was shared.
 */
export type AskMessageMetadata = ChatMessageMetadata & {
  createdAt?: string;
  feedback?: MessageFeedback | null;
  sharedForEvals?: boolean;
};

/** The AI SDK UI message of POST /chat: its data parts and metadata from the shared contract. */
export type AskUIMessage = UIMessage<
  AskMessageMetadata,
  Omit<ChatDataParts, 'sources'> & { sources: { sources: AnswerSource[] } }
>;

export function textOf(message: AskUIMessage): string {
  return message.parts.map((part) => (part.type === 'text' ? part.text : '')).join('');
}

export function sourcesOf(message: AskUIMessage): AnswerSource[] {
  const part = message.parts.find((p) => p.type === 'data-sources');
  return part?.type === 'data-sources' ? part.data.sources : [];
}

/** The check's verdicts; null until they arrive. */
export function citationsOf(message: AskUIMessage): ChatCitation[] | null {
  const part = message.parts.find((p) => p.type === 'data-citations');
  return part?.type === 'data-citations' ? part.data.citations : null;
}

/** A saved conversation as useChat's initial messages, in the shape the stream builds. */
export function toUIMessages(conversation: ConversationDetail): AskUIMessage[] {
  return conversation.messages.map((message): AskUIMessage => {
    if (message.role === 'user') {
      return {
        id: message.id,
        role: 'user',
        parts: [{ type: 'text', text: message.content }],
        metadata: {
          conversationId: conversation.id,
          messageId: message.id,
          createdAt: message.createdAt,
        },
      };
    }
    const parts: AskUIMessage['parts'] = [];
    if (message.sources.length > 0) {
      parts.push({ type: 'data-sources', data: { sources: message.sources } });
    }
    parts.push({ type: 'text', text: message.content, state: 'done' });
    // Only checked answers have verdicts; others show their chips without one.
    if (message.citationCheck === 'verified' || message.citationCheck === 'failed') {
      parts.push({ type: 'data-citations', data: { citations: message.citations } });
    }
    return {
      id: message.id,
      role: 'assistant',
      parts,
      metadata: {
        conversationId: conversation.id,
        messageId: message.id,
        createdAt: message.createdAt,
        status: message.status ?? undefined,
        fellBack: message.fellBack,
        citationCheck: message.citationCheck ?? undefined,
        feedback: message.feedback,
        sharedForEvals: message.sharedForEvals,
      },
    };
  });
}
