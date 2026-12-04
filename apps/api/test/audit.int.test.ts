import { randomUUID } from 'node:crypto';
import { createDb } from '@evidence/db';
import type { AuditEntry } from '@evidence/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TestApp } from './support/app.js';
import {
  Agent,
  createWorkspace,
  expectSignedIn,
  inviteAndJoin,
  JoinedMember,
  signUpVerified,
  uniqueEmail,
  uniqueSlug,
} from './support/auth.js';
import { testEnv } from './support/env.js';

let t: TestApp;
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });

let tenantId: string;
let ownerAgent: Agent;
let admin: JoinedMember;
let editor: JoinedMember;
let viewer: JoinedMember;
let collectionId: string;
let hrGroup: string;
let otherTenantId: string;
let otherAgent: Agent;

/** A workspace-shared document with one version (its file is never read here). */
async function sharedDocument(title: string, tenant = tenantId, collection = collectionId) {
  const documentId = randomUUID();
  const versionId = randomUUID();
  await owner.db.execute(sql`
    insert into documents (id, tenant_id, collection_id, title)
    values (${documentId}, ${tenant}, ${collection}, ${title})`);
  await owner.db.execute(sql`
    insert into document_versions (id, tenant_id, document_id, version, s3_key, file_name,
                                   mime_type, size_bytes, content_hash)
    values (${versionId}, ${tenant}, ${documentId}, 1, ${`audit-test/${versionId}`}, 'a.md',
            'text/markdown', 1, repeat('0', 64))`);
  await owner.db.execute(sql`
    insert into document_acl (tenant_id, document_id, principal_type)
    values (${tenant}, ${documentId}, 'workspace')`);
  return documentId;
}

async function entries(agent: Agent, query: object = {}): Promise<AuditEntry[]> {
  const res = await agent
    .get('/api/audit-log')
    .query({ limit: 100, ...query })
    .expect(200);
  return (res.body as { items: AuditEntry[] }).items;
}

beforeAll(async () => {
  t = await createTestApp();
  ownerAgent = await signUpVerified(t.server, t.emails, uniqueEmail('audit-owner'));
  tenantId = await createWorkspace(ownerAgent, 'Audit', uniqueSlug('audit'));
  await expectSignedIn(ownerAgent);
  admin = await inviteAndJoin(t.server, t.emails, ownerAgent, 'admin');
  editor = await inviteAndJoin(t.server, t.emails, ownerAgent, 'editor');
  viewer = await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer');
  collectionId = (
    (await ownerAgent.post('/api/collections').send({ name: 'Policies' }).expect(201)).body as {
      id: string;
    }
  ).id;
  hrGroup = (
    (await ownerAgent.post('/api/groups').send({ name: 'HR' }).expect(201)).body as { id: string }
  ).id;

  otherAgent = await signUpVerified(t.server, t.emails, uniqueEmail('audit-other'));
  otherTenantId = await createWorkspace(otherAgent, 'Other', uniqueSlug('other-audit'));
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where id in ${[tenantId, otherTenantId]}`);
  await owner.pool.end();
  await t.app.close();
});

describe('the audit log', () => {
  it('records a sharing change with who made it and what changed', async () => {
    const documentId = await sharedDocument('Pay bands');
    await editor.agent
      .put(`/api/documents/${documentId}/sharing`)
      .send({ type: 'restricted', groupIds: [hrGroup], userIds: [editor.userId] })
      .expect(200);

    expect(await entries(admin.agent, { targetId: documentId })).toEqual([
      {
        id: expect.any(String) as string,
        action: 'document.sharing_changed',
        actor: { id: editor.userId, name: 'editor member' },
        target: { type: 'document', id: documentId, label: 'Pay bands' },
        subject: null,
        metadata: {
          before: [{ principal: 'workspace', label: 'Everyone in the workspace' }],
          after: [
            { principal: `group:${hrGroup}`, label: 'HR' },
            { principal: `user:${editor.userId}`, label: 'editor member' },
          ],
        },
        createdAt: expect.any(String) as string,
      },
    ]);
  });

  it('records nothing when the sharing is unchanged, or the change is refused', async () => {
    const documentId = await sharedDocument('Handbook');
    await editor.agent
      .put(`/api/documents/${documentId}/sharing`)
      .send({ type: 'workspace' })
      .expect(200);
    await editor.agent
      .put(`/api/documents/${documentId}/sharing`)
      .send({ type: 'restricted', userIds: [viewer.userId] })
      .expect(400);
    expect(await entries(admin.agent, { targetId: documentId })).toEqual([]);
  });

  it('records group membership changes, once each', async () => {
    const group = (
      (
        await admin.agent
          .post('/api/groups')
          .send({ name: `Audit ${randomUUID()}` })
          .expect(201)
      ).body as { id: string }
    ).id;
    await admin.agent.put(`/api/groups/${group}/members/${viewer.userId}`).expect(200);
    // Adding again changes nothing and records nothing.
    await admin.agent.put(`/api/groups/${group}/members/${viewer.userId}`).expect(200);
    await admin.agent.delete(`/api/groups/${group}/members/${viewer.userId}`).expect(200);

    const found = await entries(admin.agent, { targetId: group });
    expect(found.map((e) => [e.action, e.actor?.id, e.subject?.id, e.metadata])).toEqual([
      ['group.member_removed', admin.userId, viewer.userId, { userId: viewer.userId }],
      ['group.member_added', admin.userId, viewer.userId, { userId: viewer.userId }],
    ]);
  });

  it('filters by action and pages newest first', async () => {
    const all = await entries(admin.agent, { action: 'group.member_added' });
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((e) => e.action === 'group.member_added')).toBe(true);

    const first = await admin.agent.get('/api/audit-log').query({ limit: 1 }).expect(200);
    const page = first.body as { items: AuditEntry[]; nextCursor: string };
    const second = await admin.agent
      .get('/api/audit-log')
      .query({ limit: 1, cursor: page.nextCursor })
      .expect(200);
    const next = (second.body as { items: AuditEntry[] }).items[0];
    expect(Number(next?.id)).toBeLessThan(Number(page.items[0]?.id));
  });

  it('is for admins and owners only', async () => {
    await entries(ownerAgent);
    for (const member of [editor, viewer]) {
      const res = await member.agent.get('/api/audit-log').expect(403);
      expect(res.body).toMatchObject({ code: 'INSUFFICIENT_ROLE' });
    }
  });

  it("shows only the workspace's own entries", async () => {
    const otherCollection = randomUUID();
    await owner.db.execute(sql`
      insert into collections (id, tenant_id, name) values (${otherCollection}, ${otherTenantId}, 'C')`);
    const theirs = await sharedDocument('Theirs', otherTenantId, otherCollection);
    const { rows } = await owner.db.execute<{ id: string }>(
      sql`select user_id as id from memberships where tenant_id = ${otherTenantId}`,
    );
    await otherAgent
      .put(`/api/documents/${theirs}/sharing`)
      .send({ type: 'restricted', userIds: [rows[0]?.id] })
      .expect(200);

    expect((await entries(otherAgent)).map((e) => e.target.id)).toEqual([theirs]);
    expect((await entries(admin.agent)).map((e) => e.target.id)).not.toContain(theirs);
  });

  it('keeps entries about people who left, without their name', async () => {
    const leaver = await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer');
    await admin.agent.put(`/api/groups/${hrGroup}/members/${leaver.userId}`).expect(200);
    await leaver.agent
      .post('/api/auth/organization/leave')
      .send({ organizationId: tenantId })
      .expect(200);

    const [entry] = await entries(admin.agent, { action: 'group.member_added', targetId: hrGroup });
    expect(entry).toMatchObject({
      actor: { id: admin.userId },
      target: { label: 'HR' },
      subject: null,
      metadata: { userId: leaver.userId },
    });
  });
});
