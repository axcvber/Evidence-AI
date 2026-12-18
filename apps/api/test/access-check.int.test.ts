import type { Capability, WorkspaceRole } from '@evidence/shared';
import { can, capabilities } from '@evidence/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TestApp } from './support/app.js';
import { Agent, createWorkspace, signUpVerified, uniqueEmail, uniqueSlug } from './support/auth.js';

const roles: WorkspaceRole[] = ['owner', 'admin', 'editor', 'viewer'];
const capabilityIds = Object.keys(capabilities) as Capability[];

let t: TestApp;
let tenantId: string;
const agents = {} as Record<WorkspaceRole, Agent>;

beforeAll(async () => {
  t = await createTestApp();
  agents.owner = await signUpVerified(t.server, t.emails, uniqueEmail('owner'));
  tenantId = await createWorkspace(agents.owner, 'Access check', uniqueSlug('access'));
  for (const role of ['admin', 'editor', 'viewer'] as const) {
    const email = uniqueEmail(role);
    await agents.owner
      .post('/api/auth/organization/invite-member')
      .send({ email, role })
      .expect(200);
    const invitationId = t.emails.lastLinkTo(email).split('/').pop();
    agents[role] = await signUpVerified(t.server, t.emails, email);
    await agents[role]
      .post('/api/auth/organization/accept-invitation')
      .send({ invitationId })
      .expect(200);
    await agents[role]
      .post('/api/auth/organization/set-active')
      .send({ organizationId: tenantId })
      .expect(200);
  }
});

afterAll(async () => {
  await t.app.close();
});

describe('GET /access/capabilities/:capability', () => {
  const matrix = roles.flatMap((role) =>
    capabilityIds.map((capability) => ({ role, capability, allowed: can(role, capability) })),
  );

  it.each(matrix)(
    '$role → $capability: allowed $allowed',
    async ({ role, capability, allowed }) => {
      const res = await agents[role].get(`/api/access/capabilities/${capability}`);
      if (allowed) {
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ capability, allowed: true });
      } else {
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ code: 'INSUFFICIENT_ROLE' });
      }
    },
  );

  it('refuses an unknown capability', async () => {
    const res = await agents.owner.get('/api/access/capabilities/not.a.capability');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('requires a session', async () => {
    await request(t.server).get('/api/access/capabilities/workspace.delete').expect(401);
  });

  it('performs nothing: the workspace survives an owner checking workspace.delete', async () => {
    await agents.owner.get('/api/access/capabilities/workspace.delete').expect(200);
    const res = await agents.owner.get('/api/auth/organization/get-full-organization').expect(200);
    expect(res.body).toMatchObject({ id: tenantId });
  });
});
