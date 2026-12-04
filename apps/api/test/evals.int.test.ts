import { createDb } from '@evidence/db';
import { handbookEvalSet } from '@evidence/evals';
import type { EvalCaseItem, EvalSet, EvalSetFile } from '@evidence/shared';
import { evalSetFileSchema } from '@evidence/shared';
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
let tenantId: string;
let otherTenantId: string;
let ownerAgent: Agent;
let admin: JoinedMember;
let editor: JoinedMember;
let viewer: JoinedMember;
let otherOwner: Agent;
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });

const file = (name: string): EvalSetFile =>
  evalSetFileSchema.parse({
    version: 1,
    name,
    description: 'Handbook questions',
    cases: [
      {
        type: 'factual',
        question: 'How long is parental leave?',
        evidence: [{ document: 'Leave policy', quote: 'Parental leave lasts sixteen weeks.' }],
        referenceAnswer: 'Sixteen weeks.',
        askAs: { groups: [] },
        smoke: true,
      },
      {
        type: 'multi_hop',
        question: 'Who approves leave and how is it paid?',
        evidence: [
          { document: 'Leave policy', quote: 'Managers approve leave requests.' },
          { document: 'Payroll', quote: 'Leave is paid with the monthly salary.' },
        ],
        referenceAnswer: 'Managers approve it; it is paid monthly with the salary.',
        askAs: { groups: ['HR'] },
      },
      {
        type: 'follow_up',
        question: 'And for fathers?',
        history: [
          { role: 'user', content: 'How long is parental leave?' },
          { role: 'assistant', content: 'Sixteen weeks.' },
        ],
        evidence: [{ document: 'Leave policy', quote: 'Parental leave lasts sixteen weeks.' }],
        referenceAnswer: 'Also sixteen weeks.',
        askAs: { groups: [] },
      },
      {
        type: 'unanswerable',
        question: 'What is the office wifi password?',
        askAs: { groups: [] },
      },
      {
        type: 'restricted',
        question: 'What are the salary bands?',
        evidence: [{ document: 'Salary bands', quote: 'Engineers are paid on band E.' }],
        askAs: { groups: [] },
        smoke: true,
      },
    ],
  });

const importSet = (agent: Agent, body: object) => agent.post('/api/eval-sets/import').send(body);

beforeAll(async () => {
  t = await createTestApp();
  ownerAgent = await signUpVerified(t.server, t.emails, uniqueEmail('evals-owner'));
  tenantId = await createWorkspace(ownerAgent, 'Evals', uniqueSlug('evals'));
  await expectSignedIn(ownerAgent);
  admin = await inviteAndJoin(t.server, t.emails, ownerAgent, 'admin');
  editor = await inviteAndJoin(t.server, t.emails, ownerAgent, 'editor');
  viewer = await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer');
  await ownerAgent.post('/api/groups').send({ name: 'HR' }).expect(201);
  await ownerAgent.post('/api/groups').send({ name: 'Engineering' }).expect(201);

  otherOwner = await signUpVerified(t.server, t.emails, uniqueEmail('evals-other'));
  otherTenantId = await createWorkspace(otherOwner, 'Other', uniqueSlug('evals-other'));
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where id in ${[tenantId, otherTenantId]}`);
  await owner.pool.end();
  await t.app.close();
});

describe('eval sets', () => {
  it('imports a set, lists it with counts, and exports the same file', async () => {
    const source = file('Handbook');
    const created = (await importSet(admin.agent, source).expect(201)).body as EvalSet;
    expect(created).toMatchObject({
      name: 'Handbook',
      description: 'Handbook questions',
      caseCount: 5,
      smokeCount: 2,
      typeCounts: { factual: 1, multi_hop: 1, follow_up: 1, unanswerable: 1, restricted: 1 },
    });

    const list = (await admin.agent.get('/api/eval-sets').expect(200)).body as {
      items: EvalSet[];
    };
    expect(list.items.map((s) => s.id)).toContain(created.id);

    const exported = await admin.agent.get(`/api/eval-sets/${created.id}/export`).expect(200);
    expect(exported.body).toEqual(source);
    // The export imports again, as a new set.
    await importSet(admin.agent, { ...(exported.body as EvalSetFile), name: 'Copy' }).expect(201);
  });

  it('round-trips the handbook set exactly', async () => {
    const handbook = handbookEvalSet();
    const set = (await importSet(admin.agent, handbook).expect(201)).body as EvalSet;
    expect(set.caseCount).toBe(handbook.cases.length);
    const exported = await admin.agent.get(`/api/eval-sets/${set.id}/export`).expect(200);
    expect(exported.body).toEqual(handbook);
  });

  it('lists cases in order, a page at a time and by type', async () => {
    const set = (await importSet(admin.agent, file('Paged')).expect(201)).body as EvalSet;
    const first = (await admin.agent.get(`/api/eval-sets/${set.id}/cases?limit=2`).expect(200))
      .body as { items: EvalCaseItem[]; nextCursor: string };
    expect(first.items.map((c) => c.position)).toEqual([0, 1]);
    const second = (
      await admin.agent
        .get(`/api/eval-sets/${set.id}/cases?limit=10&cursor=${first.nextCursor}`)
        .expect(200)
    ).body as { items: EvalCaseItem[]; nextCursor: string | null };
    expect(second.items.map((c) => c.position)).toEqual([2, 3, 4]);
    expect(second.nextCursor).toBeNull();

    const restricted = (
      await admin.agent.get(`/api/eval-sets/${set.id}/cases?type=restricted`).expect(200)
    ).body as { items: EvalCaseItem[] };
    expect(restricted.items).toEqual([
      expect.objectContaining({ type: 'restricted', question: 'What are the salary bands?' }),
    ]);
  });

  it('refuses a second set with the same name', async () => {
    await importSet(admin.agent, file('Twice')).expect(201);
    const res = await importSet(admin.agent, file('Twice')).expect(409);
    expect(res.body).toMatchObject({ code: 'EVAL_SET_EXISTS' });
  });

  it("refuses cases that ask as a group the workspace doesn't have, and saves nothing", async () => {
    const source = file('Unknown group');
    const res = await importSet(admin.agent, {
      ...source,
      cases: [...source.cases, { ...source.cases[0], askAs: { groups: ['Finance'] } }],
    }).expect(400);
    expect(res.body).toMatchObject({ code: 'UNKNOWN_GROUP', details: { groups: ['Finance'] } });
    const { rows } = await owner.db.execute<{ n: number }>(sql`
      select count(*)::int as n from eval_sets
      where tenant_id = ${tenantId} and name = 'Unknown group'`);
    expect(rows[0]?.n).toBe(0);
  });

  it.each([
    [
      'an unanswerable case with evidence',
      { type: 'unanswerable', evidence: [{ document: 'A', quote: 'Some quote here.' }] },
    ],
    ['a factual case without evidence', { type: 'factual', evidence: [], referenceAnswer: 'x' }],
    ['a factual case without a reference answer', { type: 'factual', referenceAnswer: undefined }],
    ['a follow-up without history', { type: 'follow_up', history: [] }],
    ['history on a factual case', { history: [{ role: 'user', content: 'Hi' }] }],
    ['a multi-hop case with one document', { type: 'multi_hop' }],
    ['a restricted case with a reference answer', { type: 'restricted' }],
  ])('refuses %s', async (_label, change) => {
    const source = file('Invalid');
    const res = await importSet(admin.agent, {
      ...source,
      cases: [{ ...source.cases[0], ...change }],
    }).expect(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('is for admins and owners only', async () => {
    for (const member of [editor, viewer]) {
      await member.agent.get('/api/eval-sets').expect(403);
      await importSet(member.agent, file(`By ${member.email}`)).expect(403);
    }
    await ownerAgent.get('/api/eval-sets').expect(200);
  });

  it("treats another workspace's set as missing", async () => {
    const set = (await importSet(admin.agent, file('Private')).expect(201)).body as EvalSet;
    await otherOwner.get(`/api/eval-sets/${set.id}/export`).expect(404, /EVAL_SET_NOT_FOUND/);
    await otherOwner.get(`/api/eval-sets/${set.id}/cases`).expect(404);
    await otherOwner.delete(`/api/eval-sets/${set.id}`).expect(404);
    const list = (await otherOwner.get('/api/eval-sets').expect(200)).body as { items: EvalSet[] };
    expect(list.items).toEqual([]);
  });

  it('deletes a set with its cases', async () => {
    const set = (await importSet(admin.agent, file('Doomed')).expect(201)).body as EvalSet;
    await admin.agent.delete(`/api/eval-sets/${set.id}`).expect(200);
    await admin.agent.get(`/api/eval-sets/${set.id}/export`).expect(404);
    const { rows } = await owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from eval_cases where eval_set_id = ${set.id}`,
    );
    expect(rows[0]?.n).toBe(0);
  });
});
