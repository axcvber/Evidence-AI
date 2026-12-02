import { describe, expect, it } from 'vitest';
import { startTracing } from './tracing.js';

describe('startTracing', () => {
  const keys = { baseUrl: 'http://localhost:3100', publicKey: 'pk', secretKey: 'sk' };

  it('registers nothing without all three Langfuse settings', () => {
    expect(startTracing({ environment: 'test' })).toBeNull();
    expect(startTracing({ ...keys, secretKey: undefined, environment: 'test' })).toBeNull();
  });

  it('registers nothing when turned off', () => {
    expect(startTracing({ ...keys, enabled: false, environment: 'test' })).toBeNull();
  });
});
