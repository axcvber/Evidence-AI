import type { Reranker } from './reranker.js';

const words = (text: string) => new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? []);

/**
 * Deterministic reranking for tests and CI: no network, no key, no cost. A document scores the
 * share of the query's words it contains; ties keep the input order. `calls` records each
 * call, and `fail` makes the next calls throw, to test the fallback.
 */
export function createFakeReranker() {
  const calls: { query: string; documents: string[]; topN: number }[] = [];
  const reranker: Reranker & { calls: typeof calls; fail: Error | null } = {
    provider: 'fake',
    model: 'fake-rerank',
    usdPerSearchUnit: 0,
    calls,
    fail: null,
    rerank(query, documents, topN) {
      calls.push({ query, documents, topN });
      if (reranker.fail) return Promise.reject(reranker.fail);
      const queryWords = words(query);
      const ranking = documents
        .map((document, index) => {
          const documentWords = words(document);
          const hits = [...queryWords].filter((word) => documentWords.has(word)).length;
          return { index, score: queryWords.size === 0 ? 0 : hits / queryWords.size };
        })
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .slice(0, topN);
      return Promise.resolve({
        ranking,
        searchUnits: documents.length === 0 ? 0 : Math.ceil(documents.length / 100),
      });
    },
  };
  return reranker;
}
