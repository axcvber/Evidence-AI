import type { Database } from '@evidence/db';
import { chatModel, ChatModelId, chatProviderOptions, fallbackChain } from '@evidence/shared';
import {
  APICallError,
  generateText,
  ModelMessage,
  NoObjectGeneratedError,
  Output,
  RetryError,
} from 'ai';
import type { z } from 'zod';
import { chatCostUsd } from '../usage/pricing.js';
import { meteredCall } from '../usage/metered.js';
import type { ModelRegistry } from './registry.js';

export interface GenerateForTenantInput {
  /** The workspace's chat model; fallbacks come from the other configured models. */
  model: ChatModelId;
  system?: string;
  messages: ModelMessage[];
  maxOutputTokens: number;
  /** What the call is for, in usage_events and Langfuse (e.g. `chat.answer`). */
  operation?: string;
  /** The AI SDK's retries per model before falling back (default 2; tests use 0). */
  maxRetries?: number;
}

export interface GenerateForTenantResult {
  text: string;
  /** The model that answered: the requested one, or a fallback. */
  model: ChatModelId;
  fellBack: boolean;
  inputTokens: number;
  outputTokens: number;
}

/**
 * A provider failure another provider might not have: rate limits, server errors, network
 * errors and timeouts (the AI SDK marks these retryable, and wraps them in RetryError once its
 * own retries are used up). Bad requests, auth errors and our cost limit are not.
 */
export function isProviderOutage(error: unknown): boolean {
  if (RetryError.isInstance(error)) return true;
  return APICallError.isInstance(error) && error.isRetryable;
}

/** Characters / 3 errs on the high side for English, so the limit check isn't too lenient. */
export function estimateTokens(input: GenerateForTenantInput): number {
  const characters =
    (input.system?.length ?? 0) +
    input.messages.reduce((sum, message) => sum + JSON.stringify(message.content).length, 0);
  return Math.ceil(characters / 3);
}

/** Every model in the chain returned output that didn't match the schema. */
export class InvalidModelOutputError extends Error {
  override readonly name = 'InvalidModelOutputError';

  constructor() {
    super('The model returned output that does not match the expected format');
  }
}

/** One attempt's result: `value` is null when the call was billed but its output is unusable. */
interface AttemptOutcome<T> {
  value: T | null;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Runs `attempt` with the workspace's model, then its fallbacks: each attempt is one metered
 * call (cost limit checked first: estimated input plus the maximum output; real tokens and
 * cost recorded after). An outage (after the AI SDK's own retries) or unusable output tries
 * the next configured model, another provider first. Other errors, and the cost limit, are
 * thrown at once.
 */
async function withModelFallback<T>(
  db: Database,
  registry: ModelRegistry,
  context: { tenantId: string; userId?: string | null },
  input: GenerateForTenantInput,
  attempt: (id: ChatModelId, operation: string) => Promise<AttemptOutcome<T>>,
): Promise<{
  value: T;
  model: ChatModelId;
  fellBack: boolean;
  inputTokens: number;
  outputTokens: number;
}> {
  const operation = input.operation ?? 'chat.generate';
  const chain = [input.model, ...fallbackChain(input.model, registry.available())].filter((id) =>
    registry.isAvailable(id),
  );
  if (chain.length === 0) throw new Error('No chat model is configured');
  const estimatedInput = estimateTokens(input);

  for (const [index, id] of chain.entries()) {
    const [provider, model] = id.split(/:(.*)/s) as [string, string];
    const next = chain[index + 1];
    let outcome: AttemptOutcome<T>;
    try {
      outcome = await meteredCall(
        db,
        {
          ...context,
          operation,
          provider,
          model,
          estimatedCostUsd: chatCostUsd(id, estimatedInput, input.maxOutputTokens),
          metadata: { model: id, attempt: index + 1 },
        },
        async () => {
          const result = await attempt(id, operation);
          return {
            value: result,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            costUsd: chatCostUsd(id, result.inputTokens, result.outputTokens),
            metadata: result.value === null ? { invalidOutput: true } : undefined,
          };
        },
      );
    } catch (error) {
      if (!next || !isProviderOutage(error)) throw error;
      console.warn(
        `${chatModel(id).label} is unavailable; falling back to ${chatModel(next).label}`,
      );
      continue;
    }
    if (outcome.value !== null) {
      return {
        value: outcome.value,
        model: id,
        fellBack: index > 0,
        inputTokens: outcome.inputTokens,
        outputTokens: outcome.outputTokens,
      };
    }
    if (!next) throw new InvalidModelOutputError();
    console.warn(
      `${chatModel(id).label} returned unusable output; falling back to ${chatModel(next).label}`,
    );
  }
  throw new Error('unreachable');
}

/** Generates text for a workspace with its chat model (see `withModelFallback`). */
export async function generateTextForTenant(
  db: Database,
  registry: ModelRegistry,
  context: { tenantId: string; userId?: string | null },
  input: GenerateForTenantInput,
): Promise<GenerateForTenantResult> {
  const result = await withModelFallback(db, registry, context, input, async (id, operation) => {
    const response = await generateText({
      model: registry.languageModel(id),
      system: input.system,
      messages: input.messages,
      maxOutputTokens: input.maxOutputTokens,
      maxRetries: input.maxRetries ?? 2,
      providerOptions: chatProviderOptions(id),
      experimental_telemetry: { isEnabled: true, functionId: operation },
    });
    return {
      value: response.text,
      inputTokens: response.usage.inputTokens ?? 0,
      outputTokens: response.usage.outputTokens ?? 0,
    };
  });
  return { ...result, text: result.value };
}

export interface GenerateObjectForTenantResult<T> {
  object: T;
  model: ChatModelId;
  fellBack: boolean;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Generates a structured object for a workspace, validated by `schema` (CLAUDE.md rule 6), with
 * the same metering and fallback as `generateTextForTenant`. Output that doesn't parse or match
 * the schema is billed, recorded, and the next model tries.
 */
export async function generateObjectForTenant<T>(
  db: Database,
  registry: ModelRegistry,
  context: { tenantId: string; userId?: string | null },
  input: GenerateForTenantInput & { schema: z.ZodType<T>; schemaName: string },
): Promise<GenerateObjectForTenantResult<T>> {
  const result = await withModelFallback(db, registry, context, input, async (id, operation) => {
    try {
      const response = await generateText({
        model: registry.languageModel(id),
        system: input.system,
        messages: input.messages,
        maxOutputTokens: input.maxOutputTokens,
        maxRetries: input.maxRetries ?? 2,
        providerOptions: chatProviderOptions(id),
        output: Output.object({ schema: input.schema, name: input.schemaName }),
        experimental_telemetry: { isEnabled: true, functionId: operation },
      });
      return {
        value: response.output,
        inputTokens: response.usage.inputTokens ?? 0,
        outputTokens: response.usage.outputTokens ?? 0,
      };
    } catch (error) {
      // Billed, but not JSON or not the schema: record it and let the next model try.
      if (NoObjectGeneratedError.isInstance(error)) {
        return {
          value: null,
          inputTokens: error.usage?.inputTokens ?? 0,
          outputTokens: error.usage?.outputTokens ?? 0,
        };
      }
      throw error;
    }
  });
  return { ...result, object: result.value };
}
