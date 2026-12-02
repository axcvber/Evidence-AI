import { APICallError, generateText, RetryError } from 'ai';
import { describe, expect, it } from 'vitest';
import { CostLimitExceededError } from '../usage/metered.js';
import { chatCostUsd } from '../usage/pricing.js';
import { createFakeChatProviders } from './fake-chat.js';
import { isProviderOutage } from './generate.js';
import { createModelRegistry, providersFromKeys } from './registry.js';

const outage = (statusCode: number) =>
  new APICallError({
    message: `HTTP ${String(statusCode)}`,
    url: 'https://example.test',
    requestBodyValues: {},
    statusCode,
    isRetryable: statusCode === 429 || statusCode >= 500,
  });

describe('the model registry', () => {
  it('offers only the providers that have a key', () => {
    const registry = createModelRegistry(providersFromKeys({ openaiApiKey: 'sk-test' }));
    expect(registry.available()).toEqual(['openai:gpt-6.2-sol', 'openai:gpt-6-luna']);
    expect(registry.isAvailable('xai:grok-4.7')).toBe(false);

    const all = createModelRegistry(
      providersFromKeys({ openaiApiKey: 'sk-test', googleApiKey: 'g', xaiApiKey: 'x' }),
    );
    expect(all.available()).toHaveLength(6);
  });

  it('resolves catalogue ids to models', async () => {
    const { providers } = createFakeChatProviders({ 'google:gemini-4-hydrogen': { text: 'hi' } });
    const registry = createModelRegistry(providers);
    const result = await generateText({
      model: registry.languageModel('google:gemini-4-hydrogen'),
      prompt: 'Hello',
    });
    expect(result.text).toBe('hi');
  });
});

describe('isProviderOutage', () => {
  it('is true for rate limits, server errors and exhausted retries', () => {
    expect(isProviderOutage(outage(429))).toBe(true);
    expect(isProviderOutage(outage(503))).toBe(true);
    expect(
      isProviderOutage(
        new RetryError({ message: 'Failed', reason: 'maxRetriesExceeded', errors: [outage(503)] }),
      ),
    ).toBe(true);
  });

  it('is false for bad requests, auth errors and the cost limit', () => {
    expect(isProviderOutage(outage(400))).toBe(false);
    expect(isProviderOutage(outage(401))).toBe(false);
    expect(isProviderOutage(new CostLimitExceededError())).toBe(false);
  });
});

describe('chatCostUsd', () => {
  it('prices input and output tokens at the catalogue rates', () => {
    // GPT-6.2 Sol: $2 in, $10 out per million.
    expect(chatCostUsd('openai:gpt-6.2-sol', 1_000_000, 100_000)).toBeCloseTo(3, 10);
    expect(() => chatCostUsd('openai:unknown', 1, 1)).toThrow(/No price/);
  });
});
