import type { Embedder, UsageLimits } from '@evidence/ai';
import { embedForTenant, passageInput } from '@evidence/ai';
import type { Database, Transaction } from '@evidence/db';
import { chunks, documents, documentVersions, withTenantContext } from '@evidence/db';
import { inProgressStatuses } from '@evidence/shared';
import { and, eq, inArray } from 'drizzle-orm';

// Re-embeds every chunk of a workspace (all versions) with today's `passageInput`, in place:
// documents, versions, chunk ids and sharing stay as they are, so eval runs and citations keep
// pointing at the same chunks. Needed after `passageInput` changes, because new versions reuse
// stored vectors of unchanged chunks. Like a worker job, it reads the workspace's chunks
// directly (no user, so no principals): it only rewrites vectors, it never returns passages.

export interface ReembedDeps {
  db: Database;
  embedder: Embedder;
  /** The workspace usage limit (MONTHLY_USAGE_LIMIT_USD): re-embedding is indexing. */
  limits: UsageLimits;
  onDocument?: (done: number, total: number) => void;
}

export interface ReembedOutcome {
  documents: number;
  chunks: number;
  /** Distinct inputs sent to the provider (identical chunks of several versions share one). */
  embedded: number;
  /** Chunks embedded by another model, left alone. */
  otherModel: number;
}

export class StillIndexingError extends Error {
  override readonly name = 'StillIndexingError';
}

/** Over-estimates cl100k tokens (about 4 characters each), for batching and the cost check. */
const estimateTokens = (text: string) => Math.ceil(text.length / 3);

export async function reembedWorkspace(
  deps: ReembedDeps,
  tenantId: string,
): Promise<ReembedOutcome> {
  const inTenant = <T>(fn: (tx: Transaction) => Promise<T>) =>
    withTenantContext(deps.db, { tenantId }, fn);

  const docs = await inTenant(async (tx) => {
    // A version being indexed could reuse a vector from before the change: finish those first.
    const [busy] = await tx
      .select({ id: documentVersions.id })
      .from(documentVersions)
      .where(inArray(documentVersions.status, [...inProgressStatuses]))
      .limit(1);
    if (busy) {
      throw new StillIndexingError('Documents are still being indexed; run this when they finish');
    }
    return tx.select({ id: documents.id, title: documents.title }).from(documents);
  });

  const outcome: ReembedOutcome = { documents: 0, chunks: 0, embedded: 0, otherModel: 0 };
  for (const [index, doc] of docs.entries()) {
    const rows = await inTenant((tx) =>
      tx
        .select({
          id: chunks.id,
          text: chunks.text,
          headingPath: chunks.headingPath,
          model: chunks.embeddingModel,
        })
        .from(chunks)
        .where(eq(chunks.documentId, doc.id)),
    );
    const mine = rows.filter((row) => row.model === deps.embedder.model);
    outcome.otherModel += rows.length - mine.length;
    if (mine.length > 0) {
      const inputs = mine.map((row) =>
        passageInput({ title: doc.title, headingPath: row.headingPath, text: row.text }),
      );
      const distinct = [...new Set(inputs)];
      const vectors = await embedForTenant(
        deps.db,
        deps.embedder,
        {
          tenantId,
          limits: deps.limits,
          operation: 'ingest.embed',
          metadata: { documentId: doc.id, reembed: true },
        },
        distinct.map((text) => ({ text, tokens: estimateTokens(text) })),
      );
      const byInput = new Map(distinct.map((text, i) => [text, vectors[i]]));

      // Locks the document like ingestion and sharing changes do. A chunk replaced meanwhile
      // (a retried version) simply isn't found by its id.
      await inTenant(async (tx) => {
        await tx
          .select({ id: documents.id })
          .from(documents)
          .where(eq(documents.id, doc.id))
          .for('update');
        for (const [i, row] of mine.entries()) {
          const vector = byInput.get(inputs[i] ?? '');
          if (!vector) throw new Error(`No vector for chunk ${row.id}`);
          await tx
            .update(chunks)
            .set({ embedding: vector })
            .where(and(eq(chunks.id, row.id), eq(chunks.embeddingModel, deps.embedder.model)));
        }
      });
      outcome.documents += 1;
      outcome.chunks += mine.length;
      outcome.embedded += distinct.length;
    }
    deps.onDocument?.(index + 1, docs.length);
  }
  return outcome;
}
