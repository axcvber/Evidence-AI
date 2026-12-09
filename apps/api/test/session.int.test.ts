import { sessionDataSchema } from '@evidence/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GET_SESSION_PER_MINUTE } from '../src/auth/better-auth/rate-limit.js';
import { createTestApp, TestApp } from './support/app.js';
import {
  Agent,
  createWorkspace,
  expectNoWorkspaceAccess,
  expectSignedIn,
  inviteAndJoin,
  randomClientIp,
  signUpVerified,
  uniqueEmail,
  uniqueSlug,
} from './support/auth.js';
import { testApiEnv } from './support/env.js';

// Better Auth's get-session, customized by buildSessionData, is the one session answer for the
// browser (useSession), Next.js Server Components and the API's AuthGuard.

let t: TestApp;

beforeAll(async () => {
  // Rate limits on, to check get-session's own per-IP limit and the stricter ones.
  t = await createTestApp({ env: testApiEnv({ AUTH_RATE_LIMIT_ENABLED: 'true' }) });
});

afterAll(async () => {
  await t.app.close();
});

async function ownerOf(label: string): Promise<{ agent: Agent; tenantId: string }> {
  const agent = await signUpVerified(t.server, t.emails, uniqueEmail(label));
  const tenantId = await createWorkspace(agent, label, uniqueSlug(label));
  return { agent, tenantId };
}

async function memberIdOf(owner: Agent, userId: string): Promise<string> {
  const res = await owner.get('/api/auth/organization/list-members').expect(200);
  const members = (res.body as { members: { id: string; userId: string }[] }).members;
  const member = members.find((m) => m.userId === userId);
  if (!member) throw new Error(`No member for ${userId}`);
  return member.id;
}

describe('get-session response', () => {
  it('matches the shared SessionData schema, with the verified active workspace', async () => {
    const { agent, tenantId } = await ownerOf('shape');
    const res = await agent.get('/api/auth/get-session').expect(200);

    expect(sessionDataSchema.safeParse(res.body).success).toBe(true);
    expect(res.body).toMatchObject({ activeWorkspace: { id: tenantId, role: 'owner' } });
  });

  it('never exposes the raw, unverified active workspace id', async () => {
    const { agent } = await ownerOf('raw-id');
    const { session } = (await agent.get('/api/auth/get-session').expect(200)).body as {
      session: Record<string, unknown>;
    };
    expect(session).not.toHaveProperty('activeOrganizationId');
    expect(session).not.toHaveProperty('activeTenantId');
  });

  it('has no uncustomized variant', async () => {
    const { agent } = await ownerOf('post');
    await agent.post('/api/auth/get-session').expect(404);
  });
});

describe('get-session and the API guard agree', () => {
  it('follows role changes and removal on the next request, in both places', async () => {
    const { agent: owner } = await ownerOf('agree');
    const member = await inviteAndJoin(t.server, t.emails, owner, 'viewer');
    const createGroup = () =>
      member.agent.post('/api/groups').send({ name: `g-${uniqueSlug('x')}` });

    expect((await expectSignedIn(member.agent)).activeWorkspace?.role).toBe('viewer');
    expect((await createGroup()).status).toBe(403);

    const memberId = await memberIdOf(owner, member.userId);
    await owner
      .post('/api/auth/organization/update-member-role')
      .send({ memberId, role: 'admin' })
      .expect(200);
    expect((await expectSignedIn(member.agent)).activeWorkspace?.role).toBe('admin');
    expect((await createGroup()).status).toBe(201);

    await owner
      .post('/api/auth/organization/remove-member')
      .send({ memberIdOrEmail: memberId })
      .expect(200);
    await expectNoWorkspaceAccess((path) => member.agent.get(path));
  });
});

describe('rate limiting', () => {
  it('limits get-session per client IP, generously', async () => {
    const { agent } = await ownerOf('limit');
    const ip = randomClientIp();
    const getSession = (from: string) =>
      agent.get('/api/auth/get-session').set('X-Forwarded-For', from);
    for (let i = 0; i < GET_SESSION_PER_MINUTE; i += 1) await getSession(ip).expect(200);
    await getSession(ip).expect(429);
    // Another visitor (the web server forwards each visitor's address) has their own budget.
    await getSession(randomClientIp()).expect(200);
  });

  it('still limits credential endpoints', async () => {
    const { agent } = await ownerOf('limit-sign-in');
    const statuses: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      const res = await agent
        .post('/api/auth/sign-in/email')
        .send({ email: uniqueEmail('nobody'), password: 'wrong password here' });
      statuses.push(res.status);
    }
    expect(statuses).toContain(429);
  });
});
