import { describe, expect, it } from 'vitest';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OutboxEmailSender } from '../src/email/outbox-email-sender.js';
import { emailTransport, rerankerKind, socialProviderCredentials } from '../src/env.js';
import { testApiEnv } from './support/env.js';

describe('API env', () => {
  it('allows logging emails instead of sending them outside production', () => {
    expect(testApiEnv({ NODE_ENV: 'development' }).RESEND_API_KEY).toBeUndefined();
  });

  it('requires a Resend key in production', () => {
    const production = {
      NODE_ENV: 'production',
      CLIENT_IP_HEADER: 'x-forwarded-for',
      OPENAI_API_KEY: 'sk-test',
    };
    expect(() => testApiEnv(production)).toThrow(/RESEND_API_KEY/);
    expect(testApiEnv({ ...production, RESEND_API_KEY: 're_test' }).RESEND_API_KEY).toBe('re_test');
  });

  it('rejects a short auth secret', () => {
    expect(() => testApiEnv({ BETTER_AUTH_SECRET: 'too-short' })).toThrow(/BETTER_AUTH_SECRET/);
  });

  it.each(['Evidence AI <evidence@dev.axlisovsky.com>', 'evidence@dev.axlisovsky.com'])(
    'accepts EMAIL_FROM %s',
    (from) => {
      expect(testApiEnv({ EMAIL_FROM: from }).EMAIL_FROM).toBe(from);
    },
  );

  it.each(['Evidence AI', 'Evidence AI <not-an-email>', '<>'])('rejects EMAIL_FROM %s', (from) => {
    expect(() => testApiEnv({ EMAIL_FROM: from })).toThrow(/EMAIL_FROM/);
  });

  it('requires an OpenAI key for search in production', () => {
    const production = {
      NODE_ENV: 'production',
      RESEND_API_KEY: 're_test',
      CLIENT_IP_HEADER: 'x-forwarded-for',
    };
    expect(() => testApiEnv(production)).toThrow(/OPENAI_API_KEY/);
    expect(testApiEnv({ ...production, OPENAI_API_KEY: 'sk-test' }).OPENAI_API_KEY).toBe('sk-test');
  });

  it('refuses fake embeddings in production', () => {
    expect(() =>
      testApiEnv({
        NODE_ENV: 'production',
        RESEND_API_KEY: 're_test',
        CLIENT_IP_HEADER: 'x-forwarded-for',
        OPENAI_API_KEY: 'sk-test',
        EMBEDDINGS_PROVIDER: 'fake',
      }),
    ).toThrow(/EMBEDDINGS_PROVIDER/);
    expect(testApiEnv({ EMBEDDINGS_PROVIDER: 'fake' }).EMBEDDINGS_PROVIDER).toBe('fake');
  });

  it('refuses fake chat models in production', () => {
    expect(() =>
      testApiEnv({
        NODE_ENV: 'production',
        RESEND_API_KEY: 're_test',
        CLIENT_IP_HEADER: 'x-forwarded-for',
        OPENAI_API_KEY: 'sk-test',
        CHAT_PROVIDER: 'fake',
      }),
    ).toThrow(/CHAT_PROVIDER/);
    expect(testApiEnv({ CHAT_PROVIDER: 'fake' }).CHAT_PROVIDER).toBe('fake');
  });

  it('picks the reranker: Cohere when a key is set, never fake in production', () => {
    expect(rerankerKind(testApiEnv({ COHERE_API_KEY: 'test-key', RERANKER: undefined }))).toBe(
      'cohere',
    );
    expect(rerankerKind(testApiEnv({ COHERE_API_KEY: '', RERANKER: undefined }))).toBe('none');
    expect(rerankerKind(testApiEnv({ COHERE_API_KEY: 'test-key', RERANKER: 'none' }))).toBe('none');
    expect(() => testApiEnv({ COHERE_API_KEY: '', RERANKER: 'cohere' })).toThrow(/COHERE_API_KEY/);
    expect(() =>
      testApiEnv({
        NODE_ENV: 'production',
        RESEND_API_KEY: 're_test',
        CLIENT_IP_HEADER: 'x-forwarded-for',
        OPENAI_API_KEY: 'sk-test',
        RERANKER: 'fake',
      }),
    ).toThrow(/RERANKER/);
  });

  it('requires an explicit client IP header in production', () => {
    const production = {
      NODE_ENV: 'production',
      RESEND_API_KEY: 're_test',
      OPENAI_API_KEY: 'sk-test',
    };
    expect(() => testApiEnv(production)).toThrow(/CLIENT_IP_HEADER/);
    expect(
      testApiEnv({ ...production, CLIENT_IP_HEADER: 'cloudfront-viewer-address' }),
    ).toBeTruthy();
  });

  it('never allows turning auth rate limits off in production', () => {
    expect(() =>
      testApiEnv({
        NODE_ENV: 'production',
        RESEND_API_KEY: 're_test',
        OPENAI_API_KEY: 'sk-test',
        CLIENT_IP_HEADER: 'x-forwarded-for',
        AUTH_RATE_LIMIT_ENABLED: 'false',
      }),
    ).toThrow(/AUTH_RATE_LIMIT_ENABLED/);
  });

  it('parses trusted proxies as a list', () => {
    expect(testApiEnv({ TRUSTED_PROXIES: '10.0.0.1, 10.0.1.0/24' }).TRUSTED_PROXIES).toEqual([
      '10.0.0.1',
      '10.0.1.0/24',
    ]);
  });
});

describe('social sign-in env', () => {
  it('enables a provider only when both its client ID and secret are set', () => {
    expect(socialProviderCredentials(testApiEnv())).toEqual({});
    expect(
      socialProviderCredentials(
        testApiEnv({ GITHUB_CLIENT_ID: 'gh-id', GITHUB_CLIENT_SECRET: 'gh-secret' }),
      ),
    ).toEqual({ github: { clientId: 'gh-id', clientSecret: 'gh-secret' } });
  });

  it.each([
    { GOOGLE_CLIENT_ID: 'id' },
    { GOOGLE_CLIENT_SECRET: 'secret' },
    { GITHUB_CLIENT_ID: 'id' },
    { GITHUB_CLIENT_SECRET: 'secret' },
  ])('rejects half a provider config: %o', (half) => {
    expect(() => testApiEnv(half)).toThrow(/Set both/);
  });
});

describe('email transport', () => {
  const production = {
    NODE_ENV: 'production',
    RESEND_API_KEY: 're_test',
    OPENAI_API_KEY: 'sk-test',
    CLIENT_IP_HEADER: 'x-forwarded-for',
  };

  it('defaults to resend with a key and console without', () => {
    expect(emailTransport(testApiEnv({ RESEND_API_KEY: 're_test' }))).toBe('resend');
    expect(emailTransport(testApiEnv())).toBe('console');
  });

  it.each(['outbox', 'console'])('refuses %s in production', (transport) => {
    expect(() =>
      testApiEnv({ ...production, EMAIL_TRANSPORT: transport, EMAIL_OUTBOX_DIR: '/tmp/x' }),
    ).toThrow(/EMAIL_TRANSPORT/);
  });

  it('needs a directory for the outbox and a key for resend', () => {
    expect(() => testApiEnv({ EMAIL_TRANSPORT: 'outbox' })).toThrow(/EMAIL_OUTBOX_DIR/);
    expect(() => testApiEnv({ EMAIL_TRANSPORT: 'resend' })).toThrow(/RESEND_API_KEY/);
    expect(
      emailTransport(testApiEnv({ EMAIL_TRANSPORT: 'outbox', EMAIL_OUTBOX_DIR: '/tmp/x' })),
    ).toBe('outbox');
  });
});

describe('OutboxEmailSender', () => {
  it('writes each email as a JSON file', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'outbox-'));
    await new OutboxEmailSender(dir).send({
      to: 'a@example.test',
      subject: 'Hi',
      text: 't',
      html: 'h',
    });
    const [file] = await readdir(dir);
    const saved = JSON.parse(await readFile(path.join(dir, file ?? ''), 'utf8')) as object;
    expect(saved).toMatchObject({ to: 'a@example.test', subject: 'Hi', text: 't', html: 'h' });
    await rm(dir, { recursive: true });
  });
});
