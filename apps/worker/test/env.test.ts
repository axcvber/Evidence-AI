import { describe, expect, it } from 'vitest';
import { loadWorkerEnv } from '../src/env.js';

const base = {
  DATABASE_URL: 'postgresql://app:secret@localhost:5440/evidence',
  REDIS_URL: 'redis://localhost:6390/0',
  S3_REGION: 'us-east-1',
  S3_BUCKET: 'evidence',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
  LANGFUSE_BASE_URL: 'http://localhost:3100',
  LANGFUSE_PUBLIC_KEY: 'pk-lf-test',
  LANGFUSE_SECRET_KEY: 'sk-lf-test',
};

describe('worker env', () => {
  it('requires both monthly usage limits in production (indexing spends too)', () => {
    const production = { ...base, NODE_ENV: 'production', OPENAI_API_KEY: 'sk-test' };
    expect(() => loadWorkerEnv(production)).toThrow(/MONTHLY_USAGE_LIMIT_USD/);
    const env = loadWorkerEnv({
      ...production,
      MONTHLY_USAGE_LIMIT_USD: '3',
      MEMBER_MONTHLY_USAGE_LIMIT_USD: '0.5',
    });
    expect(env.MONTHLY_USAGE_LIMIT_USD).toBe(3);
  });

  it('has no usage limits in development unless set', () => {
    const env = loadWorkerEnv({ ...base, NODE_ENV: 'development' });
    expect(env.MONTHLY_USAGE_LIMIT_USD).toBeUndefined();
    expect(env.MEMBER_MONTHLY_USAGE_LIMIT_USD).toBeUndefined();
  });

  it('takes the AI settings eval runs need, and refuses fakes in production', () => {
    const env = loadWorkerEnv({ ...base, ANSWER_MIN_RELEVANCE: '0.4', COHERE_API_KEY: '' });
    expect(env).toMatchObject({ ANSWER_MIN_RELEVANCE: 0.4, CHAT_PROVIDER: 'real' });
    expect(env.COHERE_API_KEY).toBeUndefined();
    const production = {
      ...base,
      NODE_ENV: 'production',
      OPENAI_API_KEY: 'sk-test',
      MONTHLY_USAGE_LIMIT_USD: '3',
      MEMBER_MONTHLY_USAGE_LIMIT_USD: '0.5',
    };
    expect(() => loadWorkerEnv({ ...production, CHAT_PROVIDER: 'fake' })).toThrow(/CHAT_PROVIDER/);
    expect(() => loadWorkerEnv({ ...production, RERANKER: 'cohere' })).toThrow(/COHERE_API_KEY/);
  });
});
