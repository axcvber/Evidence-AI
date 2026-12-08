import type { AiEnv, ChatProvider } from '@evidence/shared';
import { rerankerKind } from '@evidence/shared';
import type { Embedder } from './embeddings/embedder.js';
import { createFakeEmbedder } from './embeddings/fake-embedder.js';
import { createOpenAIEmbedder } from './embeddings/openai-embedder.js';
import { createOfflineChatProviders } from './models/fake-chat.js';
import type { ModelRegistry, RegistryProvider } from './models/registry.js';
import { createModelRegistry, providersFromKeys } from './models/registry.js';
import { createCohereReranker } from './rerank/cohere-reranker.js';
import { createFakeReranker } from './rerank/fake-reranker.js';
import type { Reranker } from './rerank/reranker.js';

// The AI providers as the environment configures them (`aiEnvSchema`), built the same way by
// the API (search and chat) and the worker (indexing and eval runs).

/** The embedder: fake when asked, OpenAI when a key is set, else none. */
export function embedderFromEnv(
  env: Pick<AiEnv, 'EMBEDDINGS_PROVIDER' | 'OPENAI_API_KEY'>,
): Embedder | null {
  if (env.EMBEDDINGS_PROVIDER === 'fake') return createFakeEmbedder();
  return env.OPENAI_API_KEY ? createOpenAIEmbedder({ apiKey: env.OPENAI_API_KEY }) : null;
}

/** The reranker `rerankerKind` picks, or null for none. */
export function rerankerFromEnv(
  env: Pick<
    AiEnv,
    'RERANKER' | 'COHERE_API_KEY' | 'COHERE_RERANK_MODEL' | 'RERANK_USD_PER_1K_SEARCHES'
  >,
): Reranker | null {
  const kind = rerankerKind(env);
  if (kind === 'fake') return createFakeReranker();
  if (kind === 'cohere' && env.COHERE_API_KEY) {
    return createCohereReranker({
      apiKey: env.COHERE_API_KEY,
      model: env.COHERE_RERANK_MODEL,
      usdPerSearchUnit: env.RERANK_USD_PER_1K_SEARCHES / 1000,
    });
  }
  return null;
}

/** Chat providers: offline fakes when asked, else a real one for each key that is set. */
export function chatProvidersFromEnv(
  env: Pick<
    AiEnv,
    'CHAT_PROVIDER' | 'OPENAI_API_KEY' | 'GOOGLE_GENERATIVE_AI_API_KEY' | 'XAI_API_KEY'
  >,
): Partial<Record<ChatProvider, RegistryProvider>> {
  if (env.CHAT_PROVIDER === 'fake') return createOfflineChatProviders().providers;
  return providersFromKeys({
    openaiApiKey: env.OPENAI_API_KEY,
    googleApiKey: env.GOOGLE_GENERATIVE_AI_API_KEY,
    xaiApiKey: env.XAI_API_KEY,
  });
}

export interface AiProviders {
  embedder: Embedder | null;
  reranker: Reranker | null;
  registry: ModelRegistry;
}

/** Everything a process needs to retrieve and answer, from its environment. */
export function createAiProviders(env: AiEnv): AiProviders {
  return {
    embedder: embedderFromEnv(env),
    reranker: rerankerFromEnv(env),
    registry: createModelRegistry(chatProvidersFromEnv(env)),
  };
}
