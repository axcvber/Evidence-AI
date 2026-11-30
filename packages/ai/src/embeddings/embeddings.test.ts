import { describe, expect, it } from 'vitest';
import { toBatches } from './batches.js';
import { assertDimensions, EmbeddingDimensionError } from './embedder.js';
import { createFakeEmbedder } from './fake-embedder.js';

describe('toBatches', () => {
  const items = (tokens: number[]) => tokens.map((t, i) => ({ id: i, tokens: t }));
  const ids = (batches: { id: number }[][]) => batches.map((b) => b.map((item) => item.id));

  it('splits by input count', () => {
    const batches = toBatches(items([1, 1, 1, 1, 1]), (i) => i.tokens, { inputs: 2, tokens: 100 });
    expect(ids(batches)).toEqual([[0, 1], [2, 3], [4]]);
  });

  it('splits by tokens, keeping order', () => {
    const batches = toBatches(items([40, 40, 40, 10]), (i) => i.tokens, { inputs: 10, tokens: 90 });
    expect(ids(batches)).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });

  it('puts an item larger than the token limit in a batch of its own', () => {
    const batches = toBatches(items([10, 500, 10]), (i) => i.tokens, { inputs: 10, tokens: 100 });
    expect(ids(batches)).toEqual([[0], [1], [2]]);
  });

  it('returns no batches for no items', () => {
    expect(toBatches([], () => 1)).toEqual([]);
  });
});

describe('createFakeEmbedder', () => {
  it('returns unit vectors of the configured size, the same for the same text', async () => {
    const embedder = createFakeEmbedder();
    const { embeddings, inputTokens } = await embedder.embed(['leave policy', 'leave policy', 'x']);

    expect(embeddings).toHaveLength(3);
    for (const vector of embeddings) {
      expect(vector).toHaveLength(1536);
      expect(Math.hypot(...vector)).toBeCloseTo(1, 6);
    }
    expect(embeddings[0]).toEqual(embeddings[1]);
    expect(embeddings[0]).not.toEqual(embeddings[2]);
    expect(inputTokens).toBe(3 + 3 + 1);
    expect(embedder.calls).toEqual([['leave policy', 'leave policy', 'x']]);
  });
});

describe('assertDimensions', () => {
  it('refuses vectors of the wrong size', () => {
    const embedder = createFakeEmbedder({ dimensions: 4 });
    expect(() => {
      assertDimensions(embedder, [[1, 2, 3]]);
    }).toThrow(EmbeddingDimensionError);
  });
});
