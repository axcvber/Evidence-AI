import { chatModel, chatModels, ChatModelId, ChatProvider } from '@evidence/shared';
import { APICallError, customProvider } from 'ai';
import type { RegistryProvider } from './registry.js';

type FakeLanguageModel = Parameters<typeof customProvider>[0] extends {
  languageModels?: Record<string, infer M>;
}
  ? M
  : never;

/** What a fake model does: answer with a text, or throw (e.g. an APICallError). */
export type FakeChatBehaviour = { text: string } | { error: Error };

/**
 * Fake chat models for every catalogue model, for tests and CI: no network, no key, no cost.
 * Each answers "answer from <model id>" unless `behaviours` says otherwise; usage is one
 * token per four characters of prompt and answer. `calls` lists the models called, in order.
 */
export interface FakeChatProviders {
  providers: Partial<Record<ChatProvider, RegistryProvider>>;
  /** The models called, in order. */
  calls: ChatModelId[];
}

export function createFakeChatProviders(
  behaviours: Partial<Record<ChatModelId, FakeChatBehaviour>> = {},
): FakeChatProviders {
  const calls: ChatModelId[] = [];
  const model = (id: ChatModelId): FakeLanguageModel => {
    const [provider, modelId] = id.split(/:(.*)/s) as [string, string];
    return {
      specificationVersion: 'v3',
      provider,
      modelId,
      supportedUrls: {},
      doGenerate(options) {
        calls.push(id);
        const behaviour = behaviours[id] ?? { text: `answer from ${id}` };
        if ('error' in behaviour) return Promise.reject(behaviour.error);
        const promptTokens = Math.ceil(JSON.stringify(options.prompt).length / 4);
        const outputTokens = Math.ceil(behaviour.text.length / 4);
        return Promise.resolve({
          content: [{ type: 'text', text: behaviour.text }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: {
            inputTokens: {
              total: promptTokens,
              noCache: promptTokens,
              cacheRead: 0,
              cacheWrite: 0,
            },
            outputTokens: { total: outputTokens, text: outputTokens, reasoning: 0 },
          },
          warnings: [],
        });
      },
      doStream() {
        return Promise.reject(new Error('The fake chat model does not stream yet'));
      },
    };
  };
  const providers: Partial<Record<ChatProvider, RegistryProvider>> = {};
  for (const provider of ['openai', 'google', 'xai'] as const) {
    const ids = chatModels.map((m) => m.id).filter((id) => chatModel(id).provider === provider);
    providers[provider] = customProvider({
      languageModels: Object.fromEntries(ids.map((id) => [id.split(':')[1] ?? id, model(id)])),
    });
  }
  return { providers, calls };
}

/**
 * A provider error as the AI SDK reports it: 429 and 5xx are retryable (an outage another
 * provider may not share), other statuses are not.
 */
export function fakeProviderError(statusCode: number): Error {
  return new APICallError({
    message: `Fake provider error ${String(statusCode)}`,
    url: 'https://fake.provider.test',
    requestBodyValues: {},
    statusCode,
    isRetryable: statusCode === 429 || statusCode >= 500,
  });
}
