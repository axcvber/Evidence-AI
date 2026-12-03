import type { ChatDataParts, ChatMessageMetadata } from '@evidence/shared';
import type { UIMessage } from 'ai';

/** An answer as the AI SDK UI (useChat) sees it: metadata plus `data-status`/`data-sources`. */
export type ChatUIMessage = UIMessage<ChatMessageMetadata, ChatDataParts>;
