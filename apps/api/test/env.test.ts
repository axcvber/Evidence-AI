import { usageLimitsFromEnv } from '@evidence/shared';
import { describe, expect, it } from 'vitest';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OutboxEmailSender } from '../src/email/outbox-email-sender.js';
import {
  emailTransport,
  rateLimitEnabled,
  rateLimitsFromEnv,
  rerankerKind,
  siteAccessEnabled,
  socialProviderCredentials,
} from '../src/env.js';
import { testApiEnv } from './support/env.js';

/** The site access gate is on in production by default, so it needs its secret. */
const SITE_ACCESS = { SITE_ACCESS_SECRET: 'site-access-secret-at-least-32-characters' };

/** Production requires both monthly usage limits. */
const USAGE_LIMITS = { MONTHLY_USAGE_LIMIT_USD: '3', MEMBER_MONTHLY_USAGE_LIMIT_USD: '0.5' };

describe('API env', () => {
  it('allows logging emails instead of sending them outside production', () => {
    expect(testApiEnv({ NODE_ENV: 'development' }).RESEND_API_KEY).toBeUndefined();
  });

  it('requires a Resend key in production', () => {
    const production = {
      NODE_ENV: 'production',
      ...SITE_ACCESS,
      ...USAGE_LIMITS,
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
      ...SITE_ACCESS,
      ...USAGE_LIMITS,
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
        ...SITE_ACCESS,
        ...USAGE_LIMITS,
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
        ...SITE_ACCESS,
        ...USAGE_LIMITS,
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
        ...SITE_ACCESS,
        ...USAGE_LIMITS,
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
      ...SITE_ACCESS,
      ...USAGE_LIMITS,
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
        ...SITE_ACCESS,
        ...USAGE_LIMITS,
        RESEND_API_KEY: 're_test',
        OPENAI_API_KEY: 'sk-test',
        CLIENT_IP_HEADER: 'x-forwarded-for',
        AUTH_RATE_LIMIT_ENABLED: 'false',
      }),
    ).toThrow(/AUTH_RATE_LIMIT_ENABLED/);
  });

  it('turns chat and search rate limits on in production only, and never off there', () => {
    const production = {
      NODE_ENV: 'production',
      ...SITE_ACCESS,
      ...USAGE_LIMITS,
      RESEND_API_KEY: 're_test',
      OPENAI_API_KEY: 'sk-test',
      CLIENT_IP_HEADER: 'x-forwarded-for',
    };
    expect(() => testApiEnv({ ...production, RATE_LIMIT_ENABLED: 'false' })).toThrow(
      /RATE_LIMIT_ENABLED/,
    );
    expect(rateLimitEnabled(testApiEnv(production))).toBe(true);
    expect(rateLimitEnabled(testApiEnv({ NODE_ENV: 'development' }))).toBe(false);
    expect(rateLimitEnabled(testApiEnv())).toBe(false);
    expect(rateLimitEnabled(testApiEnv({ RATE_LIMIT_ENABLED: 'true' }))).toBe(true);
  });

  it('turns the site access gate on in production unless set to false, and needs its secret', () => {
    const production = {
      NODE_ENV: 'production',
      ...USAGE_LIMITS,
      RESEND_API_KEY: 're_test',
      OPENAI_API_KEY: 'sk-test',
      CLIENT_IP_HEADER: 'x-forwarded-for',
    };
    expect(() => testApiEnv(production)).toThrow(/SITE_ACCESS_SECRET/);
    expect(siteAccessEnabled(testApiEnv({ ...production, ...SITE_ACCESS }))).toBe(true);
    expect(siteAccessEnabled(testApiEnv({ ...production, SITE_ACCESS_ENABLED: 'false' }))).toBe(
      false,
    );
    expect(siteAccessEnabled(testApiEnv())).toBe(false);
    expect(() => testApiEnv({ SITE_ACCESS_ENABLED: 'true' })).toThrow(/SITE_ACCESS_SECRET/);
    expect(() => testApiEnv({ ...SITE_ACCESS, SITE_ACCESS_SECRET: 'short' })).toThrow(
      /SITE_ACCESS_SECRET/,
    );
  });

  it('reads the rate-limit windows, with defaults', () => {
    expect(rateLimitsFromEnv(testApiEnv())).toEqual({
      chat: {
        user: [
          { max: 5, windowSeconds: 60 },
          { max: 25, windowSeconds: 86_400 },
        ],
        workspace: [{ max: 30, windowSeconds: 60 }],
      },
      search: {
        user: [{ max: 20, windowSeconds: 60 }],
        workspace: [{ max: 100, windowSeconds: 60 }],
      },
    });
    const custom = rateLimitsFromEnv(
      testApiEnv({
        CHAT_RATE_LIMIT_MEMBER_PER_DAY: '50',
        SEARCH_RATE_LIMIT_WORKSPACE_PER_MINUTE: '7',
      }),
    );
    expect(custom.chat.user[1]).toEqual({ max: 50, windowSeconds: 86_400 });
    expect(custom.search.workspace).toEqual([{ max: 7, windowSeconds: 60 }]);
    expect(() => testApiEnv({ CHAT_RATE_LIMIT_MEMBER_PER_MINUTE: '0' })).toThrow(
      /CHAT_RATE_LIMIT_MEMBER_PER_MINUTE/,
    );
  });

  it('requires both monthly usage limits in production, and has none elsewhere unless set', () => {
    const production = {
      NODE_ENV: 'production',
      ...SITE_ACCESS,
      RESEND_API_KEY: 're_test',
      OPENAI_API_KEY: 'sk-test',
      CLIENT_IP_HEADER: 'x-forwarded-for',
    };
    expect(() => testApiEnv(production)).toThrow(/MONTHLY_USAGE_LIMIT_USD/);
    expect(() => testApiEnv({ ...production, MONTHLY_USAGE_LIMIT_USD: '3' })).toThrow(
      /MEMBER_MONTHLY_USAGE_LIMIT_USD/,
    );
    expect(usageLimitsFromEnv(testApiEnv({ ...production, ...USAGE_LIMITS }))).toEqual({
      workspaceMonthlyUsd: 3,
      memberMonthlyUsd: 0.5,
    });
    expect(usageLimitsFromEnv(testApiEnv({ NODE_ENV: 'development' }))).toEqual({
      workspaceMonthlyUsd: null,
      memberMonthlyUsd: null,
    });
    // An empty value in the env file is no limit, not $0.
    expect(
      usageLimitsFromEnv(testApiEnv({ MONTHLY_USAGE_LIMIT_USD: '' })).workspaceMonthlyUsd,
    ).toBe(null);
    expect(() => testApiEnv({ MONTHLY_USAGE_LIMIT_USD: '-1' })).toThrow(/MONTHLY_USAGE_LIMIT_USD/);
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

  it('treats empty values as unset, so a provider can be left blank', () => {
    const blank = {
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      GITHUB_CLIENT_ID: '',
      GITHUB_CLIENT_SECRET: '',
    };
    expect(socialProviderCredentials(testApiEnv(blank))).toEqual({});
    expect(
      socialProviderCredentials(
        testApiEnv({ ...blank, GOOGLE_CLIENT_ID: 'g-id', GOOGLE_CLIENT_SECRET: 'g-secret' }),
      ),
    ).toEqual({ google: { clientId: 'g-id', clientSecret: 'g-secret' } });
    expect(() => testApiEnv({ ...blank, GITHUB_CLIENT_ID: 'gh-id' })).toThrow(/Set both/);
  });
});

describe('email transport', () => {
  const production = {
    NODE_ENV: 'production',
    ...SITE_ACCESS,
    ...USAGE_LIMITS,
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
