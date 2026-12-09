// Every LLM and embedding call goes through this package (CLAUDE.md rule 5): it checks the
// workspace's monthly cost limit first and records usage after.
export * from './citations/parse.js';
export * from './citations/verify.js';
export * from './embeddings/batches.js';
export * from './embeddings/embed-for-tenant.js';
export * from './embeddings/embed-query.js';
export * from './embeddings/embedder.js';
export * from './embeddings/fake-embedder.js';
export * from './embeddings/openai-embedder.js';
export * from './embeddings/passage-input.js';
export * from './models/fake-chat.js';
export * from './models/generate.js';
export * from './models/registry.js';
export * from './models/stream.js';
export * from './observability/trace.js';
export * from './pipeline/answer.js';
export * from './pipeline/retrieve.js';
export * from './prompts/answer.js';
export * from './prompts/injection-signals.js';
export * from './prompts/untrusted.js';
export * from './observability/tracing.js';
export * from './providers.js';
export * from './rerank/cohere-reranker.js';
export * from './rerank/fake-reranker.js';
export * from './rerank/reranker.js';
export * from './usage/metered.js';
export * from './usage/pricing.js';
