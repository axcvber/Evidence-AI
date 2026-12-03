import { answerStatuses } from '@evidence/shared';
import { sql } from 'drizzle-orm';
import {
  AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, updatedAt } from './columns.js';
import { memberships } from './memberships.js';
import { appRole, currentTenantId, currentUserId } from './rls.js';

/**
 * Conversations are private to their author, even from admins and owners: rows are visible
 * and writable only in the current tenant *and* for the current user (`app.user_id`).
 */
function ownerOnlyPolicy(tenantColumn: AnyPgColumn, userColumn: AnyPgColumn) {
  const own = sql`${tenantColumn} = ${currentTenantId} and ${userColumn} = ${currentUserId}`;
  return pgPolicy('owner_only', { for: 'all', to: appRole, using: own, withCheck: own });
}

export const conversations = pgTable(
  'conversations',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull(),
    userId: uuid().notNull(),
    /** The first question, shortened. */
    title: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // The author must be a member of the workspace; leaving it deletes their conversations.
    foreignKey({
      name: 'conversations_membership_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }).onDelete('cascade'),
    unique('conversations_tenant_id_user_unique').on(t.tenantId, t.id, t.userId),
    index('conversations_tenant_user_updated_idx').on(t.tenantId, t.userId, t.updatedAt.desc()),
    ownerOnlyPolicy(t.tenantId, t.userId),
  ],
);

export const messageRoles = ['user', 'assistant'] as const;
export const messageRole = pgEnum('message_role', messageRoles);

/** How an assistant turn ended. */
export const answerStatus = pgEnum('answer_status', answerStatuses);

/** A numbered passage given to the model; citation `[n]` refers to it. */
export interface MessageSource {
  n: number;
  chunkId: string;
  documentId: string;
  versionId: string;
  rerankScore: number | null;
}

export const messages = pgTable(
  'messages',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull(),
    conversationId: uuid().notNull(),
    /** The conversation's author (also on assistant messages, for the owner-only policy). */
    userId: uuid().notNull(),
    role: messageRole().notNull(),
    content: text().notNull(),
    /** Assistant messages only. */
    status: answerStatus(),
    /** The standalone query retrieval used (the rewritten follow-up). */
    searchQuery: text(),
    sources: jsonb().$type<MessageSource[]>().notNull().default([]),
    /** The model that answered, as a catalogue id (e.g. `openai:gpt-6.2-sol`). */
    model: text(),
    fellBack: boolean().notNull().default(false),
    /** Tokens of the answer call. */
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    /** Every paid call of the turn: rewrite, embedding, rerank and answer. */
    costUsd: numeric({ precision: 12, scale: 6 }).notNull().default('0'),
    latencyMs: integer(),
    /** From the request to the first answer text: the Phase 3 gate measures its p95. */
    firstTokenMs: integer(),
    createdAt: createdAt(),
  },
  (t) => [
    // Includes the author, so a message can only be added to its author's conversation.
    foreignKey({
      name: 'messages_conversation_fk',
      columns: [t.tenantId, t.conversationId, t.userId],
      foreignColumns: [conversations.tenantId, conversations.id, conversations.userId],
    }).onDelete('cascade'),
    index('messages_conversation_created_idx').on(t.conversationId, t.createdAt),
    check(
      'messages_status_for_assistant',
      sql`(${t.role} = 'assistant') = (${t.status} is not null)`,
    ),
    check(
      'messages_counts_non_negative',
      sql`${t.inputTokens} >= 0 and ${t.outputTokens} >= 0 and ${t.costUsd} >= 0`,
    ),
    ownerOnlyPolicy(t.tenantId, t.userId),
  ],
);

export type Conversation = typeof conversations.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;
