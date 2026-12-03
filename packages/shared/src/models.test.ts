import { describe, expect, it } from 'vitest';
import {
  chatProviderOptions,
  chatModels,
  DEFAULT_CHAT_MODEL,
  fallbackChain,
  workspaceSettingsSchema,
} from './models.js';

const all = chatModels.map((model) => model.id);

describe('fallbackChain', () => {
  it('tries another provider first, then the same provider’s other model', () => {
    expect(fallbackChain('openai:gpt-6.2-sol', all)).toEqual([
      'google:gemini-4-hydrogen',
      'xai:grok-4.7',
      'openai:gpt-6-luna',
    ]);
  });

  it('uses only the available models', () => {
    expect(
      fallbackChain('openai:gpt-6.2-sol', ['openai:gpt-6.2-sol', 'openai:gpt-6-luna']),
    ).toEqual(['openai:gpt-6-luna']);
    expect(fallbackChain('xai:grok-4.3', ['xai:grok-4.3'])).toEqual([]);
  });
});

describe('workspaceSettingsSchema', () => {
  it('keeps a known model and drops anything else', () => {
    expect(workspaceSettingsSchema.parse({ chatModel: 'xai:grok-4.7' })).toEqual({
      chatModel: 'xai:grok-4.7',
    });
    expect(workspaceSettingsSchema.parse({ chatModel: 'anthropic:old' })).toEqual({});
    expect(workspaceSettingsSchema.parse({})).toEqual({});
  });

  it('defaults to a model in the catalogue', () => {
    expect(all).toContain(DEFAULT_CHAT_MODEL);
  });
});

describe('chatProviderOptions', () => {
  it('sends the reasoning settings the models need, and nothing for the others', () => {
    expect(chatProviderOptions('google:gemini-4-hydrogen')).toEqual({
      google: { thinkingConfig: { thinkingLevel: 'low' } },
    });
    expect(chatProviderOptions('xai:grok-4.3')).toEqual({ xai: { reasoningEffort: 'none' } });
    expect(chatProviderOptions('xai:grok-4.7')).toEqual({ xai: { reasoningEffort: 'low' } });
    expect(chatProviderOptions('openai:gpt-6.2-sol')).toEqual({});
  });
});
