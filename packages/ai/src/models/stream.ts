import type { Database } from '@evidence/db';
import { chatModel, ChatModelId, chatProviderOptions, fallbackChain } from '@evidence/shared';
import { streamText } from 'ai';
import { chatCostUsd } from '../usage/pricing.js';
import {
  MeteredCallContext,
  RecordedUsage,
  recordUsage,
  releaseBudget,
  reserveBudget,
} from '../usage/metered.js';
import { estimateTokens, GenerateForTenantInput, isProviderOutage } from './generate.js';
import type { ModelRegistry } from './registry.js';
import type { TenantCallContext } from '../usage/metered.js';

export interface StreamForTenantInput extends GenerateForTenantInput {
  /** Aborting stops the generation (e.g. the client went away); the result says so. */
  abortSignal?: AbortSignal;
  /** A model that writes no text this long is stopped and the next one tries (default 30 s). */
  firstTextTimeoutMs?: number;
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

/**
 * Seen in real use: a model sat for three minutes before its first word. Nothing has reached
 * the asker by then, so another model can answer. Today's slowest normal start was ~16 s.
 */
export const FIRST_TEXT_TIMEOUT_MS = 30_000;

/** The model wrote no text within the first-text timeout. */
export class FirstTextTimeoutError extends Error {
  override readonly name = 'FirstTextTimeoutError';

  constructor(readonly model: ChatModelId) {
    super(`${chatModel(model).label} wrote nothing in time`);
  }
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
  context: TenantCallContext,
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
      attempt.error instanceof EmptyAnswerError
        ? 'returned no text'
        : attempt.error instanceof FirstTextTimeoutError
          ? 'wrote nothing in time'
          : 'is unavailable';
    console.warn(`${chatModel(id).label} ${reason}; falling back to ${chatModel(next).label}`);
  }
  throw new Error('unreachable');
}

async function streamOnce(
  db: Database,
  registry: ModelRegistry,
  context: TenantCallContext,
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
  const reservation = await reserveBudget(db, metered);
  const state = { recorded: false };
  try {
    return await streamReserved(
      registry,
      input,
      id,
      index,
      metered,
      estimatedInput,
      async (usage) => {
        await recordUsage(db, metered, usage, reservation);
        state.recorded = true;
      },
    );
  } finally {
    // Every path that doesn't record (an outage before any text, a throw) gives it back.
    if (!state.recorded) await releaseBudget(db, reservation);
  }
}

/** One attempt after its budget is reserved; `record` saves its usage and frees the budget. */
async function streamReserved(
  registry: ModelRegistry,
  input: StreamForTenantInput,
  id: ChatModelId,
  index: number,
  metered: MeteredCallContext,
  estimatedInput: number,
  record: (usage: RecordedUsage) => Promise<void>,
): Promise<Attempt> {
  const operation = metered.operation;
  const started = performance.now();
  // Stops a model that hasn't started writing in time; cleared by its first text.
  const firstText = new AbortController();
  const timer = setTimeout(() => {
    firstText.abort(new FirstTextTimeoutError(id));
  }, input.firstTextTimeoutMs ?? FIRST_TEXT_TIMEOUT_MS);
  const abortSignal = input.abortSignal
    ? AbortSignal.any([input.abortSignal, firstText.signal])
    : firstText.signal;
  const result = streamText({
    model: registry.languageModel(id),
    system: input.system,
    messages: input.messages,
    maxOutputTokens: input.maxOutputTokens,
    maxRetries: input.maxRetries ?? 2,
    providerOptions: chatProviderOptions(id),
    abortSignal,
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
        clearTimeout(timer);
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
    if (abortSignal.aborted) aborted = true;
    else failure = error;
  } finally {
    clearTimeout(timer);
  }
  const latencyMs = Math.round(performance.now() - started);
  // Our timeout, not the asker: nothing was sent, so the next model can try.
  const timedOut = firstText.signal.aborted && !input.abortSignal?.aborted && text === '';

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
    await record({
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
  if (timedOut) return { kind: 'retry', error: new FirstTextTimeoutError(id) };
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
