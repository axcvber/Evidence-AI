import { randomUUID } from 'node:crypto';
import { createDb } from '@evidence/db';
import type { ConversationDetail, EvalCandidate, EvalCaseItem, EvalSet } from '@evidence/shared';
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
import { addIndexedDocument, vectorOf } from './support/indexed-documents.js';

// PHASES 4.9: a member shares a downvoted answer; admins see it with their own sharing applied
// and turn it into an eval case whose evidence they can read.

let t: TestApp;
let tenantId: string;
let otherTenantId: string;
let ownerAgent: Agent;
let admin: JoinedMember;
let hr: JoinedMember;
let otherOwner: Agent;
let setId: string;
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });

const LEAVE = 'Parental leave lasts sixteen weeks.';
const SALARY = 'Engineers are paid on band E7.';
interface Passage {
  chunkId: string;
  documentId: string;
  versionId: string;
}
let leave: Passage;
let salary: Passage;

async function passageOf(documentId: string): Promise<Passage> {
  const { rows } = await owner.db.execute<{ id: string; version_id: string }>(
    sql`select id, version_id from chunks where document_id = ${documentId}`,
  );
  return { chunkId: rows[0]?.id ?? '', documentId, versionId: rows[0]?.version_id ?? '' };
}

const source = (n: number, p: Passage) => ({
  n,
  chunkId: p.chunkId,
  documentId: p.documentId,
  versionId: p.versionId,
  rerankScore: 0.9,
});

/**
 * A conversation of `author` written as the chat would save it: a first question answered from
 * the leave policy, then a follow-up answered from the salary bands and the leave policy.
 */
async function conversationOf(author: JoinedMember) {
  const conversationId = randomUUID();
  const ids = { q1: randomUUID(), a1: randomUUID(), q2: randomUUID(), a2: randomUUID() };
  await owner.db.execute(sql`
    insert into conversations (id, tenant_id, user_id, title)
    values (${conversationId}, ${tenantId}, ${author.userId}, 'Leave and pay')`);
  const message = async (
    id: string,
    seconds: number,
    role: 'user' | 'assistant',
    content: string,
    sources: object[] = [],
  ) =>
    owner.db.execute(sql`
      insert into messages (id, tenant_id, conversation_id, user_id, role, content, status,
                            sources, created_at)
      values (${id}, ${tenantId}, ${conversationId}, ${author.userId}, ${role}, ${content},
              ${role === 'assistant' ? 'answered' : null}, ${JSON.stringify(sources)}::jsonb,
              now() - make_interval(secs => ${60 - seconds}))`);
  await message(ids.q1, 0, 'user', 'How long is parental leave?');
  await message(ids.a1, 1, 'assistant', 'Sixteen weeks [1].', [source(1, leave)]);
  await message(ids.q2, 2, 'user', 'And what band are engineers paid on?');
  await message(ids.a2, 3, 'assistant', `Band E7 [1], during sixteen weeks of leave [2].`, [
    source(1, salary),
    source(2, leave),
  ]);
  return { conversationId, ...ids };
}

const share = (agent: Agent, messageId: string) =>
  agent.post(`/api/messages/${messageId}/share-for-evals`);
const downvote = (agent: Agent, messageId: string) =>
  agent
    .put(`/api/messages/${messageId}/feedback`)
    .send({ rating: 'down', reason: 'incomplete', comment: 'It skipped the leave rules.' })
    .expect(200);
const candidates = async (agent: Agent, status = 'open') =>
  (
    (await agent.get(`/api/eval-candidates?status=${status}`).expect(200)).body as {
      items: EvalCandidate[];
    }
  ).items;
const addCase = (agent: Agent, body: object, set = setId) =>
  agent.post(`/api/eval-sets/${set}/cases`).send(body);

const leaveCase = {
  type: 'factual',
  question: 'How long is parental leave?',
  evidence: [{ document: 'Leave policy', quote: 'Parental leave lasts sixteen weeks.' }],
  referenceAnswer: 'Sixteen weeks.',
  askAs: { groups: ['HR'] },
};

beforeAll(async () => {
  t = await createTestApp();
  ownerAgent = await signUpVerified(t.server, t.emails, uniqueEmail('cand-owner'));
  tenantId = await createWorkspace(ownerAgent, 'Candidates', uniqueSlug('cand'));
  await expectSignedIn(ownerAgent);
  admin = await inviteAndJoin(t.server, t.emails, ownerAgent, 'admin');
  hr = await inviteAndJoin(t.server, t.emails, ownerAgent, 'editor');
  const hrGroupId = (
    (await ownerAgent.post('/api/groups').send({ name: 'HR' }).expect(201)).body as { id: string }
  ).id;
  await ownerAgent.put(`/api/groups/${hrGroupId}/members/${hr.userId}`).expect(200);

  const collectionId = randomUUID();
  await owner.db.execute(sql`
    insert into collections (id, tenant_id, name) values (${collectionId}, ${tenantId}, 'Policies')`);
  leave = await passageOf(
    await addIndexedDocument(owner.db, {
      tenantId,
      collectionId,
      title: 'Leave policy',
      text: LEAVE,
      vector: await vectorOf(LEAVE),
    }),
  );
  salary = await passageOf(
    await addIndexedDocument(owner.db, {
      tenantId,
      collectionId,
      title: 'Salary bands',
      text: SALARY,
      vector: await vectorOf(SALARY),
      groupId: hrGroupId,
    }),
  );
  setId = (
    (
      await admin.agent
        .post('/api/eval-sets/import')
        .send({ version: 1, name: 'Feedback', cases: [{ ...leaveCase, askAs: { groups: [] } }] })
        .expect(201)
    ).body as EvalSet
  ).id;

  otherOwner = await signUpVerified(t.server, t.emails, uniqueEmail('cand-other'));
  otherTenantId = await createWorkspace(otherOwner, 'Other', uniqueSlug('cand-other'));
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where id in ${[tenantId, otherTenantId]}`);
  await owner.pool.end();
  await t.app.close();
});

describe('sharing a downvoted answer', () => {
  it('needs a thumbs-down, happens once, and shows on the conversation', async () => {
    const c = await conversationOf(hr);
    await share(hr.agent, c.a2).expect(400, /NOT_DOWNVOTED/);
    await downvote(hr.agent, c.a2);
    expect((await share(hr.agent, c.a2).expect(201)).body).toEqual({ shared: true });
    await share(hr.agent, c.a2).expect(409, /ALREADY_SHARED/);

    const detail = (await hr.agent.get(`/api/conversations/${c.conversationId}`).expect(200))
      .body as ConversationDetail;
    expect(detail.messages.map((m) => m.sharedForEvals)).toEqual([false, false, false, true]);
  });

  it("is only for the author's own answers", async () => {
    const c = await conversationOf(hr);
    await downvote(hr.agent, c.a2);
    // Conversations are private: anyone else, an admin included, finds nothing.
    await share(admin.agent, c.a2).expect(404, /MESSAGE_NOT_FOUND/);
    await share(ownerAgent, c.a2).expect(404);
    await share(hr.agent, c.q2).expect(404);
    await share(otherOwner, c.a2).expect(404);
  });
});

describe('shared answers, as admins see them', () => {
  it("hide answers drawn from documents the admin can't read; show the rest", async () => {
    const c = await conversationOf(hr);
    await downvote(hr.agent, c.a2);
    await share(hr.agent, c.a2).expect(201);

    const seen = (await candidates(admin.agent)).find((x) => x.question.includes('band'));
    expect(seen).toMatchObject({
      status: 'open',
      sharedBy: 'editor member',
      question: 'And what band are engineers paid on?',
      history: [
        { role: 'user', content: 'How long is parental leave?', hidden: false },
        // Answered from the leave policy, which the admin can read.
        { role: 'assistant', content: 'Sixteen weeks [1].', hidden: false },
      ],
      answer: null,
      answerHidden: true,
      answerStatus: 'answered',
      sources: [
        { available: false },
        { available: true, documentId: leave.documentId, documentTitle: 'Leave policy' },
      ],
      askAs: { groups: ['HR'] },
      feedbackReason: 'incomplete',
      comment: 'It skipped the leave rules.',
      evalCaseId: null,
    });
    expect(JSON.stringify(seen)).not.toMatch(/E7|Salary bands/);

    // Once the admin is in HR too, they see all of it.
    await ownerAgent.put(`/api/groups/${await hrGroupOf()}/members/${admin.userId}`).expect(200);
    try {
      const inHr = (await candidates(admin.agent)).find((x) => x.question.includes('band'));
      expect(inHr).toMatchObject({
        answer: 'Band E7 [1], during sixteen weeks of leave [2].',
        answerHidden: false,
        sources: [{ available: true, documentTitle: 'Salary bands' }, { available: true }],
      });
    } finally {
      await ownerAgent
        .delete(`/api/groups/${await hrGroupOf()}/members/${admin.userId}`)
        .expect(200);
    }
  });

  it('are for admins and owners of the same workspace only', async () => {
    await hr.agent.get('/api/eval-candidates').expect(403);
    expect(await candidates(otherOwner)).toEqual([]);
  });
});

describe('adding a case', () => {
  it('appends it to the set and closes the shared answer, once', async () => {
    const c = await conversationOf(hr);
    await downvote(hr.agent, c.a1);
    await share(hr.agent, c.a1).expect(201);
    const candidate = (await candidates(admin.agent)).find((x) => x.question.includes('parental'));
    if (!candidate) throw new Error('No candidate');

    const added = (
      await addCase(admin.agent, { case: leaveCase, candidateId: candidate.id }).expect(201)
    ).body as EvalCaseItem;
    expect(added).toMatchObject({ position: 1, type: 'factual', askAs: { groups: ['HR'] } });
    const closed = (await candidates(admin.agent, 'added')).find((x) => x.id === candidate.id);
    expect(closed).toMatchObject({ status: 'added', evalCaseId: added.id });
    expect(closed?.reviewedAt).not.toBeNull();

    // A second add from the same shared answer is refused, and adds nothing.
    await addCase(admin.agent, { case: leaveCase, candidateId: candidate.id }).expect(
      409,
      /EVAL_CANDIDATE_CLOSED/,
    );
    const set = (await admin.agent.get('/api/eval-sets').expect(200)).body as { items: EvalSet[] };
    expect(set.items.find((s) => s.id === setId)?.caseCount).toBe(2);
  });

  it("refuses evidence from a document the admin can't read, or that isn't there", async () => {
    const salaryCase = {
      ...leaveCase,
      question: 'What band are engineers on?',
      evidence: [{ document: 'Salary bands', quote: SALARY }],
      referenceAnswer: 'E7.',
    };
    const refused = await addCase(admin.agent, { case: salaryCase }).expect(400);
    expect(refused.body).toMatchObject({
      code: 'EVIDENCE_NOT_FOUND',
      details: { index: 0, document: 'Salary bands' },
    });
    const wrongQuote = {
      ...leaveCase,
      evidence: [{ document: 'Leave policy', quote: 'Parental leave lasts forty weeks.' }],
    };
    await addCase(admin.agent, { case: wrongQuote }).expect(400, /EVIDENCE_NOT_FOUND/);
    // The HR owner can read it, so the same case is fine for them.
    await ownerAgent.put(`/api/groups/${await hrGroupOf()}/members/${admin.userId}`).expect(200);
    try {
      await addCase(admin.agent, { case: salaryCase }).expect(201);
    } finally {
      await ownerAgent
        .delete(`/api/groups/${await hrGroupOf()}/members/${admin.userId}`)
        .expect(200);
    }
  });

  it('validates the case like an import does', async () => {
    await addCase(admin.agent, { case: { ...leaveCase, referenceAnswer: undefined } }).expect(
      400,
      /VALIDATION_FAILED/,
    );
    await addCase(admin.agent, {
      case: { ...leaveCase, askAs: { groups: ['Finance'] } },
    }).expect(400, /UNKNOWN_GROUP/);
    await addCase(admin.agent, { case: leaveCase }, randomUUID()).expect(404, /EVAL_SET_NOT_FOUND/);
    await addCase(hr.agent, { case: leaveCase }).expect(403);
    await addCase(otherOwner, { case: leaveCase }).expect(404);
  });
});

describe('dismissing', () => {
  it('closes an open shared answer once; a missing one is a 404', async () => {
    const c = await conversationOf(hr);
    await downvote(hr.agent, c.a1);
    await share(hr.agent, c.a1).expect(201);
    const candidate = (await candidates(admin.agent)).find((x) => x.question.includes('parental'));
    if (!candidate) throw new Error('No candidate');

    const dismissed = (
      await admin.agent.post(`/api/eval-candidates/${candidate.id}/dismiss`).expect(200)
    ).body as EvalCandidate;
    expect(dismissed).toMatchObject({ id: candidate.id, status: 'dismissed', evalCaseId: null });
    await admin.agent
      .post(`/api/eval-candidates/${candidate.id}/dismiss`)
      .expect(409, /EVAL_CANDIDATE_CLOSED/);
    await admin.agent
      .post(`/api/eval-candidates/${randomUUID()}/dismiss`)
      .expect(404, /EVAL_CANDIDATE_NOT_FOUND/);
    await otherOwner.post(`/api/eval-candidates/${candidate.id}/dismiss`).expect(404);
  });
});

async function hrGroupOf(): Promise<string> {
  const { rows } = await owner.db.execute<{ id: string }>(
    sql`select id from groups where tenant_id = ${tenantId} and name = 'HR'`,
  );
  return rows[0]?.id ?? '';
}
