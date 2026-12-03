import type { Database } from '@evidence/db';
import { chatModel, ChatModelId, chatProviderOptions, fallbackChain } from '@evidence/shared';
import { streamText } from 'ai';
import { chatCostUsd } from '../usage/pricing.js';
import { assertWithinLimit, MeteredCallContext, recordUsage } from '../usage/metered.js';
import { estimateTokens, GenerateForTenantInput, isProviderOutage } from './generate.js';
import type { ModelRegistry } from './registry.js';

export interface StreamForTenantInput extends GenerateForTenantInput {
  /** Aborting stops the generation (e.g. the client went away); the result says so. */
  abortSignal?: AbortSignal;
  /** Called with each piece of text as it arrives. */
  onText: (delta: string) => void;
}

export interface StreamForTenantResult {
  text: string;
  model: ChatModelId;
  fellBack: boolean;
  /** The abort signal fired before the model finished: `text` is partial. */
  aborted: boolean;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/** The model finished without writing any text (e.g. it spent its output budget thinking). */
export class EmptyAnswerError extends Error {
  override readonly name = 'EmptyAnswerError';

  constructor(readonly model: ChatModelId) {
    super(`${chatModel(model).label} returned no text`);
  }
}

/** The model failed after its text had started; `text` is what had arrived. */
export class StreamInterruptedError extends Error {
  override readonly name = 'StreamInterruptedError';

  constructor(
    readonly text: string,
    override readonly cause: unknown,
  ) {
    super('The model stopped while answering');
  }
}

/** Provider errors are Errors (APICallError, RetryError); anything else is wrapped. */
const asError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

type Attempt =
  | { kind: 'done'; result: StreamForTenantResult }
  /** Nothing reached the asker (an outage, or no text at all), so another model can answer. */
  | { kind: 'retry'; error: unknown };

/**
 * Streams text for a workspace with its chat model, metered like `generateTextForTenant`:
 * the cost limit is checked before each attempt and the usage recorded when the stream ends.
 * An outage before any text, or an answer with no text at all (billed, so recorded), tries
 * the next configured model (another provider first); once
 * text has been sent, an error ends the answer (`StreamInterruptedError`): two models' text
 * is never mixed. An aborted stream records an estimate, since providers bill partial output.
 */
export async function streamTextForTenant(
  db: Database,
  registry: ModelRegistry,
  context: { tenantId: string; userId?: string | null },
  input: StreamForTenantInput,
): Promise<StreamForTenantResult> {
  const chain = [input.model, ...fallbackChain(input.model, registry.available())].filter((id) =>
    registry.isAvailable(id),
  );
  if (chain.length === 0) throw new Error('No chat model is configured');

  for (const [index, id] of chain.entries()) {
    const attempt = await streamOnce(db, registry, context, input, id, index);
    if (attempt.kind === 'done') return attempt.result;
    const next = chain[index + 1];
    if (!next) throw asError(attempt.error);
    const reason =
      attempt.error instanceof EmptyAnswerError ? 'returned no text' : 'is unavailable';
    console.warn(`${chatModel(id).label} ${reason}; falling back to ${chatModel(next).label}`);
  }
  throw new Error('unreachable');
}

async function streamOnce(
  db: Database,
  registry: ModelRegistry,
  context: { tenantId: string; userId?: string | null },
  input: StreamForTenantInput,
  id: ChatModelId,
  index: number,
): Promise<Attempt> {
  const operation = input.operation ?? 'chat.generate';
  const [provider, model] = id.split(/:(.*)/s) as [string, string];
  const estimatedInput = estimateTokens(input);
  const metered: MeteredCallContext = {
    ...context,
    operation,
    provider,
    model,
    estimatedCostUsd: chatCostUsd(id, estimatedInput, input.maxOutputTokens),
    metadata: { model: id, attempt: index + 1 },
  };
  await assertWithinLimit(db, metered);

  const started = performance.now();
  const result = streamText({
    model: registry.languageModel(id),
    system: input.system,
    messages: input.messages,
    maxOutputTokens: input.maxOutputTokens,
    maxRetries: input.maxRetries ?? 2,
    providerOptions: chatProviderOptions(id),
    abortSignal: input.abortSignal,
    experimental_telemetry: { isEnabled: true, functionId: operation },
    // Errors arrive as stream parts and are handled below; don't also log them.
    onError: () => undefined,
  });

  let text = '';
  let usage: { inputTokens: number; outputTokens: number } | null = null;
  let aborted = false;
  let failure: unknown = null;
  try {
    for await (const part of result.fullStream) {
      if (part.type === 'text-delta') {
        text += part.text;
        input.onText(part.text);
      } else if (part.type === 'finish') {
        usage = {
          inputTokens: part.totalUsage.inputTokens ?? 0,
          outputTokens: part.totalUsage.outputTokens ?? 0,
        };
      } else if (part.type === 'abort') {
        aborted = true;
      } else if (part.type === 'error') {
        failure = part.error;
        break;
      }
    }
  } catch (error) {
    if (input.abortSignal?.aborted) aborted = true;
    else failure = error;
  }
  const latencyMs = Math.round(performance.now() - started);

  // Nothing was produced: a provider that is down or rate limited bills nothing.
  if (failure !== null && text === '' && isProviderOutage(failure)) {
    return { kind: 'retry', error: failure };
  }

  // Without the provider's count (aborted or failed mid-answer), record an estimate.
  const estimated = usage === null;
  const inputTokens = usage?.inputTokens ?? estimatedInput;
  const outputTokens = usage?.outputTokens ?? Math.ceil(text.length / 4);
  const costUsd = chatCostUsd(id, inputTokens, outputTokens);
  if (failure === null || text !== '') {
    await recordUsage(db, metered, {
      inputTokens,
      outputTokens,
      costUsd,
      latencyMs,
      metadata: estimated ? { estimated: true, aborted, failed: failure !== null } : undefined,
    });
  }
  if (failure !== null) {
    if (text === '') throw asError(failure);
    throw new StreamInterruptedError(text, failure);
  }
  // Billed (recorded above) but empty: try the next model rather than show nothing.
  if (!aborted && text.trim() === '') return { kind: 'retry', error: new EmptyAnswerError(id) };
  return {
    kind: 'done',
    result: {
      text,
      model: id,
      fellBack: index > 0,
      aborted,
      inputTokens,
      outputTokens,
      costUsd,
    },
  };
}
