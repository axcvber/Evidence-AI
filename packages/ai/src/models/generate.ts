import type { Database } from '@evidence/db';
import { chatModel, ChatModelId, chatProviderOptions, fallbackChain } from '@evidence/shared';
import { APICallError, generateText, ModelMessage, RetryError } from 'ai';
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

/**
 * Generates text for a workspace with its chat model. Each attempt is one metered call: the
 * monthly cost limit is checked first (estimated input plus the maximum output) and the real
 * tokens and cost are recorded after. When the provider is down or rate limited (after the AI
 * SDK's own retries), the next configured model is tried: another provider first. Other errors,
 * and the cost limit, are thrown at once.
 */
export async function generateTextForTenant(
  db: Database,
  registry: ModelRegistry,
  context: { tenantId: string; userId?: string | null },
  input: GenerateForTenantInput,
): Promise<GenerateForTenantResult> {
  const operation = input.operation ?? 'chat.generate';
  const chain = [input.model, ...fallbackChain(input.model, registry.available())].filter((id) =>
    registry.isAvailable(id),
  );
  if (chain.length === 0) throw new Error('No chat model is configured');
  const estimatedInput = estimateTokens(input);

  for (const [attempt, id] of chain.entries()) {
    const [provider, model] = id.split(/:(.*)/s) as [string, string];
    try {
      const result = await meteredCall(
        db,
        {
          ...context,
          operation,
          provider,
          model,
          estimatedCostUsd: chatCostUsd(id, estimatedInput, input.maxOutputTokens),
          metadata: { model: id, attempt: attempt + 1 },
        },
        async () => {
          const response = await generateText({
            model: registry.languageModel(id),
            system: input.system,
            messages: input.messages,
            maxOutputTokens: input.maxOutputTokens,
            maxRetries: input.maxRetries ?? 2,
            providerOptions: chatProviderOptions(id),
            experimental_telemetry: { isEnabled: true, functionId: operation },
          });
          const inputTokens = response.usage.inputTokens ?? 0;
          const outputTokens = response.usage.outputTokens ?? 0;
          return {
            value: { text: response.text, inputTokens, outputTokens },
            inputTokens,
            outputTokens,
            costUsd: chatCostUsd(id, inputTokens, outputTokens),
          };
        },
      );
      return { ...result, model: id, fellBack: attempt > 0 };
    } catch (error) {
      const next = chain[attempt + 1];
      if (!next || !isProviderOutage(error)) throw error;
      console.warn(
        `${chatModel(id).label} is unavailable; falling back to ${chatModel(next).label}`,
      );
    }
  }
  throw new Error('unreachable');
}
