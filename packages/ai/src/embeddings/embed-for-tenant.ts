import type { Database } from '@evidence/db';
import { inputCostUsd } from '../usage/pricing.js';
import { meteredCall } from '../usage/metered.js';
import { toBatches } from './batches.js';
import type { Embedder } from './embedder.js';

export interface EmbeddingInput {
  text: string;
  /** Token count of `text` (the chunker already knows it), used for batching and the estimate. */
  tokens: number;
}

export interface EmbedForTenantContext {
  tenantId: string;
  userId?: string | null | undefined;
  operation: string;
  metadata?: Record<string, unknown>;
  /** Called after each batch with the inputs embedded so far, e.g. to report progress. */
  onBatch?: (done: number, total: number) => Promise<void> | void;
}

/**
 * Embeds texts for a workspace in batches, each one a metered call: the cost limit is checked
 * before every batch and every batch is recorded. Returns the vectors in input order. If a
 * later batch fails, the batches already paid for stay recorded.
 */
export async function embedForTenant(
  db: Database,
  embedder: Embedder,
  context: EmbedForTenantContext,
  inputs: EmbeddingInput[],
): Promise<number[][]> {
  const { onBatch, ...callContext } = context;
  const vectors: number[][] = [];
  for (const batch of toBatches(inputs, (input) => input.tokens)) {
    const tokens = batch.reduce((sum, input) => sum + input.tokens, 0);
    const embeddings = await meteredCall(
      db,
      {
        ...callContext,
        provider: embedder.provider,
        model: embedder.model,
        estimatedCostUsd: inputCostUsd(embedder.provider, embedder.model, tokens),
        metadata: { ...callContext.metadata, inputs: batch.length },
      },
      async () => {
        const result = await embedder.embed(batch.map((input) => input.text));
        return { value: result.embeddings, inputTokens: result.inputTokens };
      },
    );
    vectors.push(...embeddings);
    await onBatch?.(vectors.length, inputs.length);
  }
  return vectors;
}
