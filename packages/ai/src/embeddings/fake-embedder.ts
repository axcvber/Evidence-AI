import { createHash } from 'node:crypto';
import { Embedder } from './embedder.js';

/**
 * Deterministic vectors from a hash of each text, for tests and CI: no network, no key, no
 * cost. Same text, same vector; unrelated texts point in unrelated directions. Billed tokens
 * are estimated at one per four characters.
 */
export function createFakeEmbedder(options: { dimensions?: number; model?: string } = {}) {
  const dimensions = options.dimensions ?? 1536;
  const calls: string[][] = [];
  const embedder: Embedder & { calls: string[][] } = {
    provider: 'fake',
    model: options.model ?? 'fake-embedding',
    dimensions,
    calls,
    embed(texts: string[]) {
      calls.push(texts);
      const embeddings = texts.map((text) => fakeVector(text, dimensions));
      const inputTokens = texts.reduce((sum, text) => sum + Math.ceil(text.length / 4), 0);
      return Promise.resolve({ embeddings, inputTokens });
    },
  };
  return embedder;
}

function fakeVector(text: string, dimensions: number): number[] {
  const values: number[] = [];
  for (let block = 0; values.length < dimensions; block++) {
    const digest = createHash('sha256').update(`${block}:${text}`).digest();
    for (let i = 0; i < digest.length && values.length < dimensions; i++) {
      values.push((digest[i] ?? 0) / 255 - 0.5);
    }
  }
  const norm = Math.hypot(...values) || 1;
  return values.map((value) => value / norm);
}
