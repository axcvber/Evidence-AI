import { createCohere } from '@ai-sdk/cohere';
import { rerank } from 'ai';
import type { Reranker, RerankResult } from './reranker.js';

export const COHERE_RERANK_MODEL = 'rerank-v4.0-pro';

/** Long enough for our largest chunk (800 tokens) plus its title and heading path. */
const MAX_TOKENS_PER_DOC = 1024;
/** Search waits at most this long, then keeps the hybrid order. */
const TIMEOUT_MS = 5_000;

/** Cohere's billed units, from the raw response (`meta.billed_units.search_units`). */
function billedSearchUnits(body: unknown): number | undefined {
  const units = (body as { meta?: { billed_units?: { search_units?: unknown } } } | undefined)?.meta
    ?.billed_units?.search_units;
  return typeof units === 'number' ? units : undefined;
}

/**
 * Cohere Rerank through the AI SDK. No retries: a failure (rate limit, timeout, outage) is
 * thrown at once, and the caller falls back to the order it already has.
 */
export function createCohereReranker(options: {
  apiKey: string;
  model?: string;
  usdPerSearchUnit?: number;
  fetch?: typeof fetch;
}): Reranker {
  const modelId = options.model ?? COHERE_RERANK_MODEL;
  const model = createCohere({ apiKey: options.apiKey, fetch: options.fetch }).reranking(modelId);
  return {
    provider: 'cohere',
    model: modelId,
    usdPerSearchUnit: options.usdPerSearchUnit ?? 0,
    async rerank(query, documents, topN): Promise<RerankResult> {
      if (documents.length === 0) return { ranking: [], searchUnits: 0 };
      const result = await rerank({
        model,
        query,
        documents,
        topN,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(TIMEOUT_MS),
        providerOptions: { cohere: { maxTokensPerDoc: MAX_TOKENS_PER_DOC } },
        experimental_telemetry: { isEnabled: true, functionId: 'search.rerank' },
      });
      return {
        ranking: result.ranking.map((item) => ({ index: item.originalIndex, score: item.score })),
        searchUnits: billedSearchUnits(result.response.body) ?? Math.ceil(documents.length / 100),
      };
    },
  };
}
