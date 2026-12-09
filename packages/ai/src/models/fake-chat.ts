import { chatModel, chatModels, ChatModelId, ChatProvider } from '@evidence/shared';
import { APICallError, customProvider, simulateReadableStream } from 'ai';
import type { RegistryProvider } from './registry.js';

type FakeLanguageModel = Parameters<typeof customProvider>[0] extends {
  languageModels?: Record<string, infer M>;
}
  ? M
  : never;

type StreamPart =
  Awaited<ReturnType<FakeLanguageModel['doStream']>>['stream'] extends ReadableStream<infer P>
    ? P
    : never;

/**
 * What a fake model does: answer with a text, or throw (e.g. an APICallError) before any
 * output. When streaming, `failAfterText` errors once the text is out, and `chunkDelayMs`
 * slows the stream (one word per chunk).
 */
export type FakeChatBehaviour =
  | {
      /** The answer, or a function of the prompt's text (e.g. a judge echoing claim ids). */
      text: string | ((prompt: string) => string);
      failAfterText?: Error;
      chunkDelayMs?: number;
    }
  | { error: Error };

/** The text parts of a prompt, joined: what a fake behaviour function reads. */
function promptText(prompt: unknown): string {
  if (!Array.isArray(prompt)) return '';
  return prompt
    .flatMap((message: { content?: unknown }) =>
      typeof message.content === 'string'
        ? [message.content]
        : Array.isArray(message.content)
          ? message.content.flatMap((part: { type?: string; text?: string }) =>
              part.type === 'text' && part.text ? [part.text] : [],
            )
          : [],
    )
    .join('\n');
}

const textOf = (behaviour: { text: string | ((prompt: string) => string) }, prompt: unknown) =>
  typeof behaviour.text === 'function' ? behaviour.text(promptText(prompt)) : behaviour.text;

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
  const usage = (prompt: unknown, text: string) => {
    const inputTokens = Math.ceil(JSON.stringify(prompt).length / 4);
    const outputTokens = Math.ceil(text.length / 4);
    return {
      inputTokens: { total: inputTokens, noCache: inputTokens, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: outputTokens, text: outputTokens, reasoning: 0 },
    };
  };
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
        return Promise.resolve({
          content: [{ type: 'text', text: textOf(behaviour, options.prompt) }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: usage(options.prompt, textOf(behaviour, options.prompt)),
          warnings: [],
        });
      },
      doStream(options) {
        calls.push(id);
        const behaviour = behaviours[id] ?? { text: `answer from ${id}` };
        if ('error' in behaviour) return Promise.reject(behaviour.error);
        const text = textOf(behaviour, options.prompt);
        const words = text.split(/(?<= )/);
        const chunks: StreamPart[] = [
          { type: 'stream-start', warnings: [] },
          { type: 'text-start', id: 'text' },
          ...words.map((delta): StreamPart => ({ type: 'text-delta', id: 'text', delta })),
          { type: 'text-end', id: 'text' },
          behaviour.failAfterText
            ? { type: 'error', error: behaviour.failAfterText }
            : {
                type: 'finish',
                finishReason: { unified: 'stop', raw: 'stop' },
                usage: usage(options.prompt, text),
              },
        ];
        return Promise.resolve({
          stream: simulateReadableStream({
            chunks,
            chunkDelayInMs: behaviour.chunkDelayMs ?? 0,
            initialDelayInMs: 0,
          }),
        });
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

/**
 * A fake citation judge (the `chat.verify` call): gives every claim in the prompt `verdict`,
 * with all its cited sources as supporting unless `supporting` picks them.
 */
export function fakeCitationJudge(
  verdict: 'supported' | 'partial' | 'unsupported' = 'supported',
  supporting?: (cites: number[]) => number[],
): FakeChatBehaviour {
  return {
    text: (prompt) =>
      JSON.stringify({
        claims: [...prompt.matchAll(/<claim id="(\d+)" cites="([\d,]+)">/g)].map((match) => {
          const cites = (match[2] ?? '').split(',').map(Number);
          return {
            id: Number(match[1]),
            verdict,
            supportingSources: supporting ? supporting(cites) : cites,
            reason: `fake ${verdict}`,
          };
        }),
      }),
  };
}

/** What every offline model answers: one sentence citing the first source. */
export const OFFLINE_ANSWER = 'This is an offline answer from the first passage found [1].';

/**
 * Fake providers for running the app offline (`CHAT_PROVIDER=fake`, e.g. end-to-end tests):
 * every model answers `OFFLINE_ANSWER`, rewrites a follow-up into the question as asked, and
 * judges every citation supported. Never for production.
 */
export function createOfflineChatProviders(): FakeChatProviders {
  const judge = fakeCitationJudge('supported');
  const behaviour: FakeChatBehaviour = {
    text: (prompt) => {
      if (prompt.includes('<claims>') && 'text' in judge && typeof judge.text === 'function') {
        return judge.text(prompt);
      }
      const followUp = /^Last question: <question>(.*)<\/question>$/m.exec(prompt);
      if (followUp) return followUp[1] ?? '';
      return OFFLINE_ANSWER;
    },
    chunkDelayMs: 15,
  };
  return createFakeChatProviders(Object.fromEntries(chatModels.map((m) => [m.id, behaviour])));
}
