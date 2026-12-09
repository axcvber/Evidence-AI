import type { Transaction } from '@evidence/db';
import { chunks, documents, loadUserPrincipals, readableDocuments } from '@evidence/db';
import { and, eq, inArray } from 'drizzle-orm';

// Eval results and shared feedback hold passages and answers produced for someone else (a
// case's askAs groups, the member who shared an answer). Whoever views them sees only what
// their own sharing allows: these helpers say which of those passages the viewer can read.

export interface ReadableChunk {
  documentId: string;
  documentTitle: string;
}

/**
 * The chunks among `chunkIds` whose document the user can read today, with the document. A
 * deleted chunk or document isn't readable (fail closed).
 */
export async function readableChunks(
  tx: Transaction,
  userId: string,
  chunkIds: readonly string[],
): Promise<Map<string, ReadableChunk>> {
  const ids = [...new Set(chunkIds)];
  if (ids.length === 0) return new Map();
  const principals = await loadUserPrincipals(tx, userId);
  const rows = await tx
    .select({ chunkId: chunks.id, documentId: documents.id, documentTitle: documents.title })
    .from(chunks)
    .innerJoin(documents, eq(documents.id, chunks.documentId))
    .where(and(inArray(chunks.id, ids), readableDocuments(principals)));
  return new Map(
    rows.map((row) => [
      row.chunkId,
      { documentId: row.documentId, documentTitle: row.documentTitle },
    ]),
  );
}
