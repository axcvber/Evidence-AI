import { createOpenAI } from '@ai-sdk/openai';
import { embedMany } from 'ai';
import { assertDimensions, Embedder, EmbeddingResult } from './embedder.js';

export const OPENAI_EMBEDDING_MODEL = 'text-embedding-3-small';
export const OPENAI_EMBEDDING_DIMENSIONS = 1536;

/**
 * OpenAI text-embedding-3-small through the AI SDK. Rate limits and server errors are retried
 * with exponential backoff (3 times); errors after that reach the caller.
 */
export function createOpenAIEmbedder(options: { apiKey: string }): Embedder {
  const model = createOpenAI({ apiKey: options.apiKey }).embeddingModel(OPENAI_EMBEDDING_MODEL);
  const embedder: Embedder = {
    provider: 'openai',
    model: OPENAI_EMBEDDING_MODEL,
    dimensions: OPENAI_EMBEDDING_DIMENSIONS,
    async embed(texts: string[]): Promise<EmbeddingResult> {
      const result = await embedMany({
        model,
        values: texts,
        maxRetries: 3,
        // Traced in Langfuse with tokens and latency; the texts (whole passages during
        // ingestion) aren't copied into the trace.
        experimental_telemetry: { isEnabled: true, functionId: 'embed', recordInputs: false },
      });
      assertDimensions(embedder, result.embeddings);
      return { embeddings: result.embeddings, inputTokens: result.usage.tokens };
    },
  };
  return embedder;
}
