import type { MessageSource } from '@evidence/db';
import {
  chunks,
  citations,
  conversations,
  documents,
  evalCandidates,
  feedback,
  groupMembers,
  loadUserPrincipals,
  messages,
  readableDocuments,
} from '@evidence/db';
import type {
  ConversationDetail,
  ConversationMessage,
  ConversationSummary,
  MessageFeedback,
  StoredChatSource,
} from '@evidence/shared';
import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { decodeCursor, toPage } from '../common/cursor.js';
import type { Actor } from '../documents/actor.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import {
  AlreadySharedError,
  ConversationNotFoundError,
  MessageNotFoundError,
  NotDownvotedError,
} from './chat.errors.js';
import { excerptOf } from './excerpt.js';

/** Earlier turns kept with a shared answer (an eval case keeps at most 10). */
const SHARED_HISTORY_TURNS = 6;

interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** `%`, `_` and `\` match themselves in an ILIKE pattern. */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * Reading back, deleting and rating the caller's own conversations. Every query runs in the
 * request's tenant transaction, where the owner-only policy hides everyone else's rows (an
 * admin's included), so "not yours" and "doesn't exist" are the same 404.
 */
@Injectable()
export class ConversationsService {
  constructor(private readonly tenantDb: TenantDb) {}

  async list(query: {
    limit: number;
    cursor?: string | undefined;
    q?: string | undefined;
  }): Promise<Page<ConversationSummary>> {
    const after = query.cursor ? decodeCursor(query.cursor, 2) : undefined;
    const q = query.q ? likePattern(query.q) : undefined;
    const rows = await this.tenantDb.tx
      .select({
        id: conversations.id,
        title: conversations.title,
        createdAt: conversations.createdAt,
        updatedAt: conversations.updatedAt,
        // Exact to the microsecond, for the cursor.
        cursorAt: sql<string>`${conversations.updatedAt}::text`,
      })
      .from(conversations)
      .where(
        and(
          q
            ? sql`(${conversations.title} ilike ${q} or exists (
                select 1 from ${messages}
                where ${messages.conversationId} = ${conversations.id} and ${messages.content} ilike ${q}))`
            : undefined,
          after
            ? sql`(${conversations.updatedAt}, ${conversations.id}) < (${after[0]}::timestamptz, ${after[1]}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(conversations.updatedAt), desc(conversations.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit, (row) => [row.cursorAt, row.id]);
    return {
      items: page.items.map((row) => ({
        id: row.id,
        title: row.title,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
    };
  }

  async get(actor: Actor, conversationId: string): Promise<ConversationDetail> {
    const tx = this.tenantDb.tx;
    const [conversation] = await tx
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId));
    if (!conversation) throw new ConversationNotFoundError();

    const rows = await tx
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(asc(messages.createdAt), asc(messages.id));
    const ids = rows.map((row) => row.id);
    const [citationRows, feedbackRows, sources, sharedRows] = await Promise.all([
      ids.length === 0
        ? []
        : tx
            .select()
            .from(citations)
            .where(inArray(citations.messageId, ids))
            .orderBy(asc(citations.sentenceStart), asc(citations.id)),
      ids.length === 0 ? [] : tx.select().from(feedback).where(inArray(feedback.messageId, ids)),
      this.readableSources(
        actor,
        rows.flatMap((row) => row.sources),
      ),
      ids.length === 0
        ? []
        : tx
            .select({ messageId: evalCandidates.messageId })
            .from(evalCandidates)
            .where(inArray(evalCandidates.messageId, ids)),
    ]);
    const shared = new Set(sharedRows.map((row) => row.messageId));

    return {
      id: conversation.id,
      title: conversation.title,
      createdAt: conversation.createdAt.toISOString(),
      updatedAt: conversation.updatedAt.toISOString(),
      messages: rows.map((row): ConversationMessage => ({
        id: row.id,
        role: row.role,
        content: row.content,
        status: row.status,
        model: row.model,
        fellBack: row.fellBack,
        citationCheck: row.citationCheck,
        sources: row.sources.map(
          (source): StoredChatSource =>
            sources.get(source.chunkId)?.(source.n) ?? { n: source.n, available: false },
        ),
        citations: citationRows
          .filter((c) => c.messageId === row.id)
          .map((c) => ({
            n: c.sourceNumber,
            sentenceStart: c.sentenceStart,
            sentenceEnd: c.sentenceEnd,
            verdict: c.verdict,
          })),
        feedback: toFeedback(feedbackRows.find((f) => f.messageId === row.id)),
        sharedForEvals: shared.has(row.id),
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  /**
   * The saved sources' passages that the caller can still read, with today's principals:
   * a document unshared from them since (or deleted) shows only its number, never its title.
   */
  private async readableSources(
    actor: Actor,
    saved: MessageSource[],
  ): Promise<Map<string, (n: number) => StoredChatSource>> {
    const chunkIds = [...new Set(saved.map((source) => source.chunkId))];
    if (chunkIds.length === 0) return new Map();
    const tx = this.tenantDb.tx;
    const principals = await loadUserPrincipals(tx, actor.userId);
    const rows = await tx
      .select({
        chunkId: chunks.id,
        documentId: chunks.documentId,
        versionId: chunks.versionId,
        chunkIndex: chunks.chunkIndex,
        text: chunks.text,
        headingPath: chunks.headingPath,
        pageStart: chunks.pageStart,
        pageEnd: chunks.pageEnd,
        documentTitle: documents.title,
      })
      .from(chunks)
      .innerJoin(documents, eq(documents.id, chunks.documentId))
      .where(and(inArray(chunks.id, chunkIds), readableDocuments(principals)));
    return new Map(
      rows.map((row) => [
        row.chunkId,
        (n: number): StoredChatSource => ({
          n,
          available: true,
          chunkId: row.chunkId,
          documentId: row.documentId,
          versionId: row.versionId,
          chunkIndex: row.chunkIndex,
          documentTitle: row.documentTitle,
          headingPath: row.headingPath,
          pageStart: row.pageStart,
          pageEnd: row.pageEnd,
          excerpt: excerptOf(row.text),
        }),
      ]),
    );
  }

  async delete(conversationId: string): Promise<void> {
    const deleted = await this.tenantDb.tx
      .delete(conversations)
      .where(eq(conversations.id, conversationId))
      .returning({ id: conversations.id });
    if (deleted.length === 0) throw new ConversationNotFoundError();
  }

  async rate(
    actor: Actor,
    messageId: string,
    input: {
      rating: 'up' | 'down';
      reason?: MessageFeedback['reason'] | undefined;
      comment?: string | undefined;
    },
  ): Promise<MessageFeedback> {
    await this.assertAnswer(messageId);
    const values = {
      rating: input.rating,
      reason: input.reason ?? null,
      // A blank comment (trimmed to '') is no comment.
      comment: input.comment === '' ? null : (input.comment ?? null),
    };
    const [row] = await this.tenantDb.tx
      .insert(feedback)
      .values({ tenantId: actor.tenantId, userId: actor.userId, messageId, ...values })
      .onConflictDoUpdate({
        target: feedback.messageId,
        set: { ...values, updatedAt: new Date() },
      })
      .returning();
    const saved = toFeedback(row);
    if (!saved) throw new MessageNotFoundError();
    return saved;
  }

  async unrate(messageId: string): Promise<void> {
    await this.assertAnswer(messageId);
    await this.tenantDb.tx.delete(feedback).where(eq(feedback.messageId, messageId));
  }

  /**
   * Shares one of the caller's downvoted answers with the workspace's admins: a copy of the
   * question, the turns before it, the answer and its passages, the caller's groups (who the
   * eval case should ask as) and their feedback. The owner-only policy means only the author's
   * own answers are found. Admins read it with their own sharing applied (EvalCandidatesService).
   */
  async shareForEvals(actor: Actor, messageId: string): Promise<void> {
    const tx = this.tenantDb.tx;
    const [answer] = await tx
      .select()
      .from(messages)
      .where(and(eq(messages.id, messageId), eq(messages.role, 'assistant')));
    if (!answer?.status) throw new MessageNotFoundError();
    const [rating] = await tx.select().from(feedback).where(eq(feedback.messageId, messageId));
    if (rating?.rating !== 'down') throw new NotDownvotedError();

    const earlier = await tx
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, answer.conversationId),
          // Compared in SQL: a JS Date would drop the timestamp's microseconds.
          sql`(${messages.createdAt}, ${messages.id}) < (
            select m.created_at, m.id from messages m where m.id = ${answer.id})`,
        ),
      )
      .orderBy(asc(messages.createdAt), asc(messages.id));
    const questionAt = earlier.findLastIndex((row) => row.role === 'user');
    const question = earlier[questionAt];
    if (!question) throw new MessageNotFoundError();
    const history = earlier.slice(Math.max(0, questionAt - SHARED_HISTORY_TURNS), questionAt);
    const groups = await tx
      .select({ groupId: groupMembers.groupId })
      .from(groupMembers)
      .where(eq(groupMembers.userId, actor.userId));

    const inserted = await tx
      .insert(evalCandidates)
      .values({
        tenantId: actor.tenantId,
        messageId,
        sharedBy: actor.userId,
        question: question.content,
        history: history.map((row) => ({
          role: row.role,
          content: row.content,
          sourceChunkIds: row.sources.map((source) => source.chunkId),
        })),
        answer: answer.content,
        answerStatus: answer.status,
        sourceChunkIds: answer.sources.map((source) => source.chunkId),
        askAsGroupIds: groups.map((row) => row.groupId),
        feedbackReason: rating.reason,
        comment: rating.comment,
      })
      .onConflictDoNothing({ target: evalCandidates.messageId })
      .returning({ id: evalCandidates.id });
    if (inserted.length === 0) throw new AlreadySharedError();
  }

  /** Only the caller's own answers (not questions) can be rated. */
  private async assertAnswer(messageId: string): Promise<void> {
    const [row] = await this.tenantDb.tx
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.id, messageId), eq(messages.role, 'assistant')));
    if (!row) throw new MessageNotFoundError();
  }
}

function toFeedback(
  row:
    | { rating: 'up' | 'down'; reason: MessageFeedback['reason']; comment: string | null }
    | undefined,
): MessageFeedback | null {
  return row ? { rating: row.rating, reason: row.reason, comment: row.comment } : null;
}
