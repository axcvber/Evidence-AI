import { describe, expect, it } from 'vitest';
import { ROUTES, withQuery } from './routes.js';

describe('ROUTES', () => {
  it('builds workspace paths from the slug', () => {
    const workspace = ROUTES.WORKSPACE('acme-dev');
    expect(workspace.ASK).toBe('/w/acme-dev/ask');
    expect(workspace.HISTORY).toBe('/w/acme-dev/history');
    expect(workspace.SETTINGS.MEMBERS).toBe('/w/acme-dev/settings/members');
  });

  it('encodes path parameters', () => {
    expect(ROUTES.INVITE('a/b?c')).toBe('/invite/a%2Fb%3Fc');
  });
});

describe('withQuery', () => {
  it('encodes values and leaves out undefined ones', () => {
    expect(withQuery(ROUTES.LOGIN, { next: '/w/acme/ask?x=1&y=2', error: undefined })).toBe(
      '/login?next=%2Fw%2Facme%2Fask%3Fx%3D1%26y%3D2',
    );
  });

  it('returns the bare path without parameters', () => {
    expect(withQuery(ROUTES.VERIFY_EMAIL, { next: undefined })).toBe('/verify-email');
  });

  it('round-trips a nested next path', () => {
    const next = withQuery(ROUTES.ACCOUNT.DELETE, { token: 'abc+/=' });
    const url = new URL(withQuery(ROUTES.LOGIN, { next }), 'http://local');
    expect(url.searchParams.get('next')).toBe(next);
  });
});
