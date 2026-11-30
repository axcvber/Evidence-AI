/** Vectors from one embedding call, in input order, with the tokens the provider billed. */
export interface EmbeddingResult {
  embeddings: number[][];
  inputTokens: number;
}

/**
 * An embedding model. Every implementation returns vectors of `dimensions` length; the
 * database column has a fixed size, so changing models means a new column and re-indexing.
 */
export interface Embedder {
  readonly provider: string;
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[]): Promise<EmbeddingResult>;
}

export class EmbeddingDimensionError extends Error {
  override readonly name = 'EmbeddingDimensionError';
}

export function assertDimensions(embedder: Embedder, embeddings: number[][]): void {
  const wrong = embeddings.find((vector) => vector.length !== embedder.dimensions);
  if (wrong) {
    throw new EmbeddingDimensionError(
      `${embedder.model} returned ${wrong.length} dimensions, expected ${embedder.dimensions}`,
    );
  }
}
