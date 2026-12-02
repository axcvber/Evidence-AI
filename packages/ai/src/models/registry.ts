import { createOpenAI } from '@ai-sdk/openai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createXai } from '@ai-sdk/xai';
import { chatModel, ChatModelId, ChatProvider, chatModels } from '@evidence/shared';
import { createProviderRegistry, LanguageModel } from 'ai';

/** A provider the AI SDK registry accepts (the V3 provider specification). */
export type RegistryProvider = Parameters<typeof createProviderRegistry>[0][string];

/** The chat models this server can call: the catalogue, narrowed to configured providers. */
export interface ModelRegistry {
  /** Catalogue models whose provider is configured, in catalogue order. */
  available(): ChatModelId[];
  isAvailable(id: ChatModelId): boolean;
  languageModel(id: ChatModelId): LanguageModel;
}

export interface ModelRegistryKeys {
  openaiApiKey?: string | undefined;
  googleApiKey?: string | undefined;
  xaiApiKey?: string | undefined;
}

/** Real providers for the keys that are set; a provider without a key isn't offered. */
export function providersFromKeys(
  keys: ModelRegistryKeys,
): Partial<Record<ChatProvider, RegistryProvider>> {
  const providers: Partial<Record<ChatProvider, RegistryProvider>> = {};
  if (keys.openaiApiKey) providers.openai = createOpenAI({ apiKey: keys.openaiApiKey });
  if (keys.googleApiKey) providers.google = createGoogleGenerativeAI({ apiKey: keys.googleApiKey });
  if (keys.xaiApiKey) providers.xai = createXai({ apiKey: keys.xaiApiKey });
  return providers;
}

/**
 * The AI SDK provider registry over the given providers (ids `provider:model`, as in the
 * catalogue). Tests pass `customProvider`s with mock models instead of real ones.
 */
export function createModelRegistry(
  providers: Partial<Record<ChatProvider, RegistryProvider>>,
): ModelRegistry {
  const registry = createProviderRegistry(providers as Record<string, RegistryProvider>);
  const configured = new Set(Object.keys(providers));
  const available = chatModels
    .map((model) => model.id)
    .filter((id) => configured.has(chatModel(id).provider));
  return {
    available: () => [...available],
    isAvailable: (id) => available.includes(id),
    languageModel: (id) => registry.languageModel(id as `${string}:${string}`),
  };
}
