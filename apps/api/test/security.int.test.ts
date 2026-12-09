import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUTH_MAX_BODY_BYTES } from '../src/common/request-guards.js';
import { createTestApp, TestApp } from './support/app.js';
import { browser, signUpVerified, uniqueEmail } from './support/auth.js';
import { TEST_WEB_ORIGIN } from './support/env.js';

// Request checks and headers in front of every route (PHASES 5.2): cross-site requests, the
// size of what Better Auth reads, and the API's response headers.

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
});

afterAll(async () => {
  await t.app.close();
});

const code = (res: request.Response) => (res.body as { code?: string }).code;

describe('cross-site requests', () => {
  it('refuses unsafe requests whose Origin is another site, on Nest and Better Auth routes', async () => {
    const agent = await signUpVerified(t.server, t.emails, uniqueEmail('csrf'));
    const evil = 'https://evil.example';
    for (const res of [
      await agent.post('/api/collections').set('Origin', evil).send({ name: 'Nope' }),
      await agent.post('/api/auth/sign-out').set('Origin', evil),
      await request(t.server).post('/api/site-access').set('Origin', evil).send({ code: 'x' }),
    ]) {
      expect(res.status).toBe(403);
      expect(code(res)).toBe('CROSS_SITE_REQUEST');
    }
    // The session survived the forged sign-out.
    await agent.get('/api/auth/get-session').expect(200);
  });

  it('refuses requests the browser marks as cross-site, even without an Origin', async () => {
    const res = await request(t.server)
      .post('/api/auth/sign-in/email')
      .set('Sec-Fetch-Site', 'cross-site')
      .send({ email: 'x@example.test', password: 'whatever-password' });
    expect(res.status).toBe(403);
    expect(code(res)).toBe('CROSS_SITE_REQUEST');
  });

  it('allows same-origin requests, requests without an Origin, and safe methods from anywhere', async () => {
    const agent = await signUpVerified(t.server, t.emails, uniqueEmail('same-site'));
    // browser() sends the app's own Origin.
    expect(
      (await agent.post('/api/auth/sign-out').set('Sec-Fetch-Site', 'same-origin')).status,
    ).toBe(200);
    // The web server's own calls send no Origin.
    expect(code(await request(t.server).post('/api/site-access').send({ code: 'x' }))).not.toBe(
      'CROSS_SITE_REQUEST',
    );
    await request(t.server).get('/api/health').set('Origin', 'https://evil.example').expect(200);
    expect(TEST_WEB_ORIGIN).toBe(new URL(t.env.BETTER_AUTH_URL).origin);
  });
});

describe('request size', () => {
  it('refuses Better Auth requests over the limit before Better Auth reads them', async () => {
    const res = await browser(t.server)
      .post('/api/auth/sign-in/email')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'x@example.test', password: 'p'.repeat(AUTH_MAX_BODY_BYTES) }));
    expect(res.status).toBe(413);
    expect(code(res)).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('response headers', () => {
  it('marks every API response as uncacheable and not sniffable, and hides the framework', async () => {
    for (const res of [
      await request(t.server).get('/api/health'),
      await request(t.server).get('/api/auth/get-session'),
      await request(t.server).get('/api/collections'),
    ]) {
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['x-powered-by']).toBeUndefined();
    }
  });
});
