import type { EvalCandidateRow } from '@evidence/db';
import { evalCandidates, groups, users } from '@evidence/db';
import type { EvalCandidate, EvalCandidateStatus } from '@evidence/shared';
import { Injectable } from '@nestjs/common';
import { and, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import { decodeCursor, toPage } from '../common/cursor.js';
import type { Actor } from '../documents/actor.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import { EvalCandidateClosedError, EvalCandidateNotFoundError } from './eval.errors.js';
import type { ReadableChunk } from './readable-chunks.js';
import { readableChunks } from './readable-chunks.js';

type Row = EvalCandidateRow & { sharedByName: string | null; cursorAt: string };

/**
 * Downvoted answers members shared for evals, as an admin may see them: the answer and earlier
 * answers were written from the author's documents, so each is shown only when the viewer can
 * read every passage it drew on, and passages show a title only when readable.
 */
@Injectable()
export class EvalCandidatesService {
  constructor(private readonly tenantDb: TenantDb) {}

  async list(
    viewer: Actor,
    query: { limit: number; cursor?: string | undefined; status: EvalCandidateStatus },
  ): Promise<{ items: EvalCandidate[]; nextCursor: string | null }> {
    const after = query.cursor ? decodeCursor(query.cursor, 2) : undefined;
    const rows = await this.select()
      .where(
        and(
          eq(evalCandidates.status, query.status),
          after
            ? sql`(${evalCandidates.createdAt}, ${evalCandidates.id}) < (${after[0]}::timestamptz, ${after[1]}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(evalCandidates.createdAt), desc(evalCandidates.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit, (row) => [row.cursorAt, row.id]);
    return { items: await this.present(viewer, page.items), nextCursor: page.nextCursor };
  }

  async dismiss(viewer: Actor, evalCandidateId: string): Promise<EvalCandidate> {
    await this.close(viewer, evalCandidateId, { status: 'dismissed', evalCaseId: null });
    return this.get(viewer, evalCandidateId);
  }

  /** Marks an open candidate added or dismissed; one that isn't open can't change again. */
  async close(
    viewer: Actor,
    evalCandidateId: string,
    to: { status: 'added'; evalCaseId: string } | { status: 'dismissed'; evalCaseId: null },
  ): Promise<void> {
    const updated = await this.tenantDb.tx
      .update(evalCandidates)
      .set({ ...to, reviewedBy: viewer.userId, reviewedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(evalCandidates.id, evalCandidateId), eq(evalCandidates.status, 'open')))
      .returning({ id: evalCandidates.id });
    if (updated.length > 0) return;
    const [exists] = await this.tenantDb.tx
      .select({ id: evalCandidates.id })
      .from(evalCandidates)
      .where(eq(evalCandidates.id, evalCandidateId));
    throw exists ? new EvalCandidateClosedError() : new EvalCandidateNotFoundError();
  }

  private async get(viewer: Actor, evalCandidateId: string): Promise<EvalCandidate> {
    const rows = await this.select().where(eq(evalCandidates.id, evalCandidateId));
    const [item] = await this.present(viewer, rows);
    if (!item) throw new EvalCandidateNotFoundError();
    return item;
  }

  private select() {
    return this.tenantDb.tx
      .select({
        ...getTableColumns(evalCandidates),
        // Users RLS hides people who are no longer members: their name is null.
        sharedByName: users.name,
        cursorAt: sql<string>`${evalCandidates.createdAt}::text`,
      })
      .from(evalCandidates)
      .leftJoin(users, eq(users.id, evalCandidates.sharedBy))
      .$dynamic();
  }

  private async present(viewer: Actor, rows: Row[]): Promise<EvalCandidate[]> {
    const tx = this.tenantDb.tx;
    const readable = await readableChunks(
      tx,
      viewer.userId,
      rows.flatMap((row) => [
        ...row.sourceChunkIds,
        ...row.history.flatMap((turn) => turn.sourceChunkIds),
      ]),
    );
    const groupIds = [...new Set(rows.flatMap((row) => row.askAsGroupIds))];
    const groupNames = new Map(
      groupIds.length === 0
        ? []
        : (
            await tx
              .select({ id: groups.id, name: groups.name })
              .from(groups)
              .where(inArray(groups.id, groupIds))
          ).map((row) => [row.id, row.name]),
    );
    return rows.map((row) => toCandidate(row, readable, groupNames));
  }
}

function toCandidate(
  row: Row,
  readable: Map<string, ReadableChunk>,
  groupNames: Map<string, string>,
): EvalCandidate {
  const allReadable = (chunkIds: string[]) => chunkIds.every((id) => readable.has(id));
  const answerShown = allReadable(row.sourceChunkIds);
  return {
    id: row.id,
    status: row.status,
    sharedBy: row.sharedByName,
    question: row.question,
    history: row.history.map((turn) => {
      // The author's own questions are theirs to share; an answer may repeat its passages.
      const hidden = turn.role === 'assistant' && !allReadable(turn.sourceChunkIds);
      return { role: turn.role, content: hidden ? null : turn.content, hidden };
    }),
    answer: answerShown ? row.answer : null,
    answerHidden: !answerShown,
    answerStatus: row.answerStatus,
    sources: row.sourceChunkIds.map((id) => {
      const chunk = readable.get(id);
      return chunk
        ? { available: true, documentId: chunk.documentId, documentTitle: chunk.documentTitle }
        : { available: false };
    }),
    askAs: {
      groups: row.askAsGroupIds.flatMap((id) => {
        const name = groupNames.get(id);
        return name ? [name] : [];
      }),
    },
    feedbackReason: row.feedbackReason,
    comment: row.comment,
    evalCaseId: row.evalCaseId,
    createdAt: row.createdAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
  };
}
