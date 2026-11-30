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
