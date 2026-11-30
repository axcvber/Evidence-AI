import { describe, expect, it } from 'vitest';
import { inputCostUsd, UnknownModelPriceError } from './pricing.js';

describe('inputCostUsd', () => {
  it('prices text-embedding-3-small at $0.02 per million tokens', () => {
    expect(inputCostUsd('openai', 'text-embedding-3-small', 1_000_000)).toBeCloseTo(0.02);
    expect(inputCostUsd('openai', 'text-embedding-3-small', 500)).toBeCloseTo(0.00001);
  });

  it('refuses a model without a price instead of recording $0', () => {
    expect(() => inputCostUsd('openai', 'unknown-model', 10)).toThrow(UnknownModelPriceError);
  });
});
