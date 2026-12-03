import { z } from 'zod';

// Chat models a workspace can choose, through the AI SDK provider registry in packages/ai.
// Prices are USD per million tokens, checked on each provider's pricing page on 2026-12-02
// (OpenAI: up to 272K context; xAI: prompts under 200K tokens). Update them with the provider.

export const chatProviders = ['openai', 'google', 'xai'] as const;
export type ChatProvider = (typeof chatProviders)[number];

export const chatProviderLabels: Record<ChatProvider, string> = {
  openai: 'OpenAI',
  google: 'Google',
  xai: 'xAI',
};

/** A JSON value, as AI SDK `providerOptions` take them. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type ChatProviderOptions = Record<string, Record<string, JsonValue>>;

export const chatModels = [
  {
    id: 'openai:gpt-6.2-sol',
    provider: 'openai',
    label: 'GPT-6.2 Sol',
    description: 'Balanced quality and cost',
    inputUsdPerMillion: 2,
    outputUsdPerMillion: 10,
  },
  {
    id: 'openai:gpt-6-luna',
    provider: 'openai',
    label: 'GPT-6 Luna',
    description: 'Fastest and cheapest',
    inputUsdPerMillion: 0.1,
    outputUsdPerMillion: 0.5,
  },
  {
    id: 'google:gemini-4-hydrogen',
    provider: 'google',
    label: 'Gemini 4 Hydrogen',
    description: 'Balanced quality and cost',
    inputUsdPerMillion: 1.5,
    outputUsdPerMillion: 7.5,
    // By default it can spend the whole output budget thinking and return no text (seen on a
    // 1,500-token answer); 'low' thought ~240 tokens and answered. 'minimal' is refused (400).
    providerOptions: { google: { thinkingConfig: { thinkingLevel: 'low' } } },
  },
  {
    id: 'google:gemini-3.5-flash-lite',
    provider: 'google',
    label: 'Gemini 3.5 Flash-Lite',
    description: 'Fast and low cost',
    inputUsdPerMillion: 0.3,
    outputUsdPerMillion: 2.5,
  },
  {
    id: 'xai:grok-4.7',
    provider: 'xai',
    label: 'Grok 4.7',
    description: 'Most capable Grok model',
    inputUsdPerMillion: 2,
    outputUsdPerMillion: 6,
    // Always reasons ('none' is refused). On a real answer prompt its default thought
    // 1,200-1,600 tokens (17-23 s, once 50 s); 'low' thought 530-630 (10-12 s).
    providerOptions: { xai: { reasoningEffort: 'low' } },
  },
  {
    id: 'xai:grok-4.3',
    provider: 'xai',
    label: 'Grok 4.3',
    description: 'Lower cost Grok model',
    inputUsdPerMillion: 1.25,
    outputUsdPerMillion: 2.5,
    // It reasons by default (~300 tokens, ~5 s for a one-line answer, and past maxOutputTokens);
    // 'none' answered the same in 1.5 s.
    providerOptions: { xai: { reasoningEffort: 'none' } },
  },
] as const satisfies readonly {
  id: `${ChatProvider}:${string}`;
  provider: ChatProvider;
  label: string;
  description: string;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  /** Provider settings sent with every call (AI SDK `providerOptions`), e.g. reasoning effort. */
  providerOptions?: ChatProviderOptions;
}[];

export type ChatModel = (typeof chatModels)[number];
export type ChatModelId = ChatModel['id'];

export const chatModelIdSchema = z.enum(
  chatModels.map((model) => model.id) as [ChatModelId, ...ChatModelId[]],
);

export const DEFAULT_CHAT_MODEL: ChatModelId = 'openai:gpt-6.2-sol';

/** The AI SDK `providerOptions` a model is always called with (reasoning settings). */
export function chatProviderOptions(id: ChatModelId): ChatProviderOptions {
  const model = chatModel(id);
  return 'providerOptions' in model ? model.providerOptions : {};
}

export function chatModel(id: ChatModelId): ChatModel {
  const model = chatModels.find((candidate) => candidate.id === id);
  if (!model) throw new Error(`Unknown chat model ${id}`);
  return model;
}

/** Each provider's cheap, fast model, used for small helper calls such as query rewriting. */
export const fastChatModels: Record<ChatProvider, ChatModelId> = {
  openai: 'openai:gpt-6-luna',
  google: 'google:gemini-3.5-flash-lite',
  xai: 'xai:grok-4.3',
};

/** The fast model of `model`'s provider. */
export function fastModelFor(model: ChatModelId): ChatModelId {
  return fastChatModels[chatModel(model).provider];
}

/**
 * The models to try after `primary` fails, among those `available`: the first model of each
 * other provider (so an outage at one provider is survived), then the rest of the primary's.
 */
export function fallbackChain(
  primary: ChatModelId,
  available: readonly ChatModelId[],
): ChatModelId[] {
  const provider = chatModel(primary).provider;
  const others = chatProviders
    .filter((candidate) => candidate !== provider)
    .flatMap((other) => available.filter((id) => chatModel(id).provider === other).slice(0, 1));
  const sameProvider = available.filter(
    (id) => id !== primary && chatModel(id).provider === provider,
  );
  return [...others, ...sameProvider];
}

/** App settings kept in `tenants.settings` (JSONB). Unknown or invalid values are ignored. */
export const workspaceSettingsSchema = z.object({
  chatModel: chatModelIdSchema.optional().catch(undefined),
});

export type WorkspaceSettings = z.output<typeof workspaceSettingsSchema>;
