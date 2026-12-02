import { chatModels } from '@evidence/shared';

/**
 * USD per million input tokens. Checked against https://developers.openai.com/api/docs/pricing
 * on 2026-11-30; update it when the provider changes prices.
 */
const INPUT_USD_PER_MILLION: Record<string, number> = {
  'openai:text-embedding-3-small': 0.02,
  // Tests: priced like the real model so cost limits behave the same.
  'fake:fake-embedding': 0.02,
};

export class UnknownModelPriceError extends Error {
  override readonly name = 'UnknownModelPriceError';
}

/** The cost of `inputTokens` on a model. Unknown models throw, so spend is never recorded as $0. */
export function inputCostUsd(provider: string, model: string, inputTokens: number): number {
  const price = INPUT_USD_PER_MILLION[`${provider}:${model}`];
  if (price === undefined) {
    throw new UnknownModelPriceError(`No price for ${provider}:${model}`);
  }
  return (inputTokens / 1_000_000) * price;
}

/**
 * The cost of a chat call: input and output tokens at the model's catalogue prices
 * (packages/shared models.ts). Unknown models throw, as for embeddings.
 */
export function chatCostUsd(modelId: string, inputTokens: number, outputTokens: number): number {
  const model = chatModels.find((candidate) => candidate.id === modelId);
  if (!model) throw new UnknownModelPriceError(`No price for ${modelId}`);
  return (
    (inputTokens / 1_000_000) * model.inputUsdPerMillion +
    (outputTokens / 1_000_000) * model.outputUsdPerMillion
  );
}
