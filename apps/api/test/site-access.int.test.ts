import { randomUUID } from 'node:crypto';
import { createDb, siteAccessCodes } from '@evidence/db';
import {
  hashAccessCode,
  SITE_ACCESS_COOKIE,
  SITE_ACCESS_HEADER,
  SITE_ACCESS_REQUIRED,
  signSiteAccess,
} from '@evidence/shared';
import { inArray } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addAccessCode,
  listAccessCodes,
  pruneAccessCodes,
  revokeAccessCode,
} from '../src/site-access/access-codes.js';
import { createTestApp, TestApp } from './support/app.js';
import { browser, randomClientIp } from './support/auth.js';
import { testEnv } from './support/env.js';

const SECRET = 'site-access-test-secret-at-least-32-characters';
const auth = createDb(testEnv.TEST_AUTH_DATABASE_URL, { max: 1 });
const labels: string[] = [];

let t: TestApp;

async function newCode(): Promise<{ label: string; code: string }> {
  const label = `test-${randomUUID()}`;
  labels.push(label);
  return { label, ...(await addAccessCode(auth.db, { label, days: 1 })) };
}

/** Enters a code from a fresh IP and returns the cookie pair to send back (`name=value`). */
async function enter(code: string): Promise<string> {
  const res = await request(t.server)
    .post('/api/site-access')
    .set('X-Forwarded-For', randomClientIp())
    .send({ code })
    .expect(200);
  const setCookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const cookie = setCookie.find((c) => c.startsWith(`${SITE_ACCESS_COOKIE}=`));
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Lax/);
  return (cookie ?? '').split(';')[0] ?? '';
}

function expectRefused(res: request.Response) {
  expect(res.status).toBe(403);
  expect((res.body as { code: string }).code).toBe(SITE_ACCESS_REQUIRED);
  expect(res.headers[SITE_ACCESS_HEADER]).toBe('required');
}

beforeAll(async () => {
  t = await createTestApp({
    siteAccess: { enabled: true, secret: SECRET, cacheMs: 0 },
    rateLimits: { enabled: true },
  });
});

afterAll(async () => {
  if (labels.length > 0) {
    await auth.db.delete(siteAccessCodes).where(inArray(siteAccessCodes.label, labels));
  }
  await t.app.close();
  await auth.pool.end();
});

describe('site access gate', () => {
  it('refuses every route without the cookie, Better Auth included, but not health checks', async () => {
    expectRefused(await request(t.server).get('/api/eval-runs'));
    expectRefused(await request(t.server).get('/api/auth/get-session'));
    expectRefused(
      await request(t.server)
        .post('/api/auth/sign-up/email')
        .send({ email: 'x@example.test', password: 'whatever-password', name: 'X' }),
    );
    await request(t.server).get('/api/health').expect(200);
  });

  it('lets a good code in: the cookie reaches the routes behind it', async () => {
    const { code } = await newCode();
    const cookie = await enter(code);
    // Behind the gate the usual rules apply: no session means 401, not the gate's 403.
    expect((await request(t.server).get('/api/eval-runs').set('Cookie', cookie)).status).toBe(401);
    const session = await request(t.server).get('/api/auth/get-session').set('Cookie', cookie);
    expect(session.status).toBe(200);
    // The code is case-insensitive and ignores surrounding spaces.
    await enter(` ${code.toLowerCase()} `);
  });

  it('refuses a wrong code, and limits attempts per IP', async () => {
    const ip = randomClientIp();
    const attempt = (code: string) =>
      request(t.server).post('/api/site-access').set('X-Forwarded-For', ip).send({ code });
    const wrong = await attempt('NOPE-NOPE-NOPE-NOPE');
    expect(wrong.status).toBe(400);
    expect((wrong.body as { code: string }).code).toBe('INVALID_ACCESS_CODE');
    expect(wrong.headers['set-cookie']).toBeUndefined();
    for (let i = 1; i < 10; i++) await attempt(`WRONG-${String(i)}`).expect(400);
    // The 11th attempt is refused before the code is even checked, a good one included.
    const { code } = await newCode();
    const limited = await attempt(code);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    // Another IP still gets in.
    await enter(code);
  });

  it('stops a revoked code at once (no cache in this test) and clears its cookie', async () => {
    const { label, code } = await newCode();
    const cookie = await enter(code);
    await request(t.server).get('/api/auth/get-session').set('Cookie', cookie).expect(200);
    await revokeAccessCode(auth.db, label);

    const res = await request(t.server).get('/api/auth/get-session').set('Cookie', cookie);
    expectRefused(res);
    const cleared = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    expect(
      cleared.some((c) => c.startsWith(`${SITE_ACCESS_COOKIE}=;`) && c.includes('Max-Age=0')),
    ).toBe(true);
    await request(t.server)
      .post('/api/site-access')
      .set('X-Forwarded-For', randomClientIp())
      .send({ code })
      .expect(400);
  });

  it('refuses an expired code, at entry and through a cookie made before it expired', async () => {
    const code = 'EXPI-RED0-CODE-0000';
    const label = `test-${randomUUID()}`;
    labels.push(label);
    const [row] = await auth.db
      .insert(siteAccessCodes)
      .values({
        label,
        codeHash: await hashAccessCode(code),
        expiresAt: new Date(Date.now() - 1000),
      })
      .returning({ id: siteAccessCodes.id });
    await request(t.server)
      .post('/api/site-access')
      .set('X-Forwarded-For', randomClientIp())
      .send({ code })
      .expect(400);
    const cookie = `${SITE_ACCESS_COOKIE}=${await signSiteAccess(row?.id ?? '', SECRET)}`;
    expectRefused(await request(t.server).get('/api/auth/get-session').set('Cookie', cookie));
  });

  it('refuses a tampered cookie', async () => {
    const { code } = await newCode();
    const other = await newCode();
    const value = (await enter(code)).slice(SITE_ACCESS_COOKIE.length + 1);
    const [, signature] = value.split('.');
    const otherId = (
      await auth.db
        .select({ id: siteAccessCodes.id })
        .from(siteAccessCodes)
        .where(inArray(siteAccessCodes.label, [other.label]))
    )[0]?.id;
    const forged = [
      // Another real code's id with this code's signature.
      `${otherId ?? ''}.${signature ?? ''}`,
      // This code's id with a changed signature.
      `${value.slice(0, -2)}xx`,
      // Signed with another secret.
      await signSiteAccess(value.split('.')[0] ?? '', `${SECRET}-other`),
      'garbage',
    ];
    for (const cookie of forged) {
      expectRefused(
        await browser(t.server)
          .get('/api/auth/get-session')
          .set('Cookie', `${SITE_ACCESS_COOKIE}=${cookie}`),
      );
    }
  });
});

describe('pruning codes', () => {
  it('deletes revoked and expired codes, and keeps active ones', async () => {
    const prefix = `test-prune-${randomUUID()}-`;
    const active = `${prefix}active`;
    const revoked = `${prefix}revoked`;
    const expired = `${prefix}expired`;
    labels.push(active, revoked, expired);
    await addAccessCode(auth.db, { label: active, days: 1 });
    await addAccessCode(auth.db, { label: revoked, days: 1 });
    await revokeAccessCode(auth.db, revoked);
    await auth.db.insert(siteAccessCodes).values({
      label: expired,
      codeHash: await hashAccessCode(`PRUN-E${randomUUID().slice(0, 13)}`),
      expiresAt: new Date(Date.now() - 1000),
    });

    expect(await pruneAccessCodes(auth.db, prefix)).toEqual([expired, revoked].sort());
    const left = (await listAccessCodes(auth.db)).filter((c) => c.label.startsWith(prefix));
    expect(left).toEqual([expect.objectContaining({ label: active, status: 'active' })]);
    expect(await pruneAccessCodes(auth.db, prefix)).toEqual([]);
  });
});
