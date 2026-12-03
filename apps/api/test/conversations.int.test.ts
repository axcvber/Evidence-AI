import { createOfflineChatProviders, OFFLINE_ANSWER } from '@evidence/ai';
import { createDb } from '@evidence/db';
import type {
  ChatMessageMetadata,
  ConversationDetail,
  ConversationSummary,
} from '@evidence/shared';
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
import { testApiEnv, testEnv } from './support/env.js';
import { addIndexedDocument, vectorOf } from './support/indexed-documents.js';

// Offline chat models: every answer is OFFLINE_ANSWER (citing [1]) and every citation is
// judged supported.
let t: TestApp;
let tenantId: string;
let ownerAgent: Agent;
let viewer: JoinedMember;
let other: JoinedMember;
let leaveDocumentId: string;
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });

/** Asks over POST /chat and waits for the whole stream; returns the start metadata. */
async function ask(agent: Agent, message: string, conversationId?: string) {
  const res = await agent
    .post('/api/chat')
    .send({ message, conversationId })
    .buffer(true)
    .parse((r, done) => {
      let text = '';
      r.setEncoding('utf8');
      r.on('data', (chunk: string) => (text += chunk));
      r.on('end', () => done(null, text));
    })
    .expect(200);
  const start = String(res.body)
    .split('\n')
    .filter((line) => line.startsWith('data: {'))
    .map(
      (line) =>
        JSON.parse(line.slice('data: '.length)) as { type: string; messageMetadata?: unknown },
    )
    .find((part) => part.type === 'start');
  return start?.messageMetadata as ChatMessageMetadata;
}

async function detail(agent: Agent, id: string): Promise<ConversationDetail> {
  return (await agent.get(`/api/conversations/${id}`).expect(200)).body as ConversationDetail;
}

async function list(
  agent: Agent,
  query = '',
): Promise<{ items: ConversationSummary[]; nextCursor: string | null }> {
  return (await agent.get(`/api/conversations${query}`).expect(200)).body as {
    items: ConversationSummary[];
    nextCursor: string | null;
  };
}

beforeAll(async () => {
  t = await createTestApp({
    chatProviders: createOfflineChatProviders().providers,
    env: testApiEnv({ ANSWER_MIN_RELEVANCE: '0.1' }),
  });
  ownerAgent = await signUpVerified(t.server, t.emails, uniqueEmail('conv-owner'));
  tenantId = await createWorkspace(ownerAgent, 'Conversations', uniqueSlug('conv'));
  await expectSignedIn(ownerAgent);
  viewer = await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer');
  other = await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer');
  const collectionId = (
    (await ownerAgent.post('/api/collections').send({ name: 'Policies' }).expect(201)).body as {
      id: string;
    }
  ).id;
  const add = async (title: string, text: string) =>
    addIndexedDocument(owner.db, {
      tenantId,
      collectionId,
      title,
      text,
      vector: await vectorOf(text),
    });
  leaveDocumentId = await add('Leave policy', 'Parental leave lasts sixteen weeks for all staff.');
  await add('Expenses', 'Expenses are paid monthly by the finance team.');
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where id = ${tenantId}`);
  await owner.pool.end();
  await t.app.close();
});

describe('GET /conversations/:id', () => {
  it('returns the messages with their sources, citations and feedback', async () => {
    const first = await ask(viewer.agent, 'How long is parental leave?');
    await ask(viewer.agent, 'And is it paid monthly like expenses?', first.conversationId);

    const conversation = await detail(viewer.agent, first.conversationId);
    expect(conversation.title).toBe('How long is parental leave?');
    expect(conversation.messages.map((m) => [m.role, m.status])).toEqual([
      ['user', null],
      ['assistant', 'answered'],
      ['user', null],
      ['assistant', 'answered'],
    ]);
    const answer = conversation.messages[1];
    expect(answer).toMatchObject({
      id: first.messageId,
      content: OFFLINE_ANSWER,
      citationCheck: 'verified',
      feedback: null,
      citations: [
        { n: 1, sentenceStart: 0, sentenceEnd: OFFLINE_ANSWER.length, verdict: 'supported' },
      ],
    });
    expect(answer?.sources[0]).toMatchObject({
      n: 1,
      available: true,
      documentId: leaveDocumentId,
      documentTitle: 'Leave policy',
      chunkIndex: 0,
      excerpt: 'Parental leave lasts sixteen weeks for all staff.',
    });
  });

  it("is a 404 for anyone else's conversation, the workspace owner's included", async () => {
    const { conversationId, messageId } = await ask(viewer.agent, 'How long is parental leave?');
    for (const agent of [other.agent, ownerAgent]) {
      await agent.get(`/api/conversations/${conversationId}`).expect(404, /CONVERSATION_NOT_FOUND/);
      await agent.delete(`/api/conversations/${conversationId}`).expect(404);
      await agent
        .put(`/api/messages/${messageId}/feedback`)
        .send({ rating: 'up' })
        .expect(404, /MESSAGE_NOT_FOUND/);
      await agent.delete(`/api/messages/${messageId}/feedback`).expect(404);
      expect((await list(agent)).items.map((c) => c.id)).not.toContain(conversationId);
    }
    await viewer.agent.get(`/api/conversations/${conversationId}`).expect(200);
  });

  it('hides a source the asker can no longer read, title included', async () => {
    const { conversationId } = await ask(viewer.agent, 'How long is parental leave?');
    const groupId = (
      (
        await ownerAgent
          .post('/api/groups')
          .send({ name: `Leave ${conversationId}` })
          .expect(201)
      ).body as { id: string }
    ).id;
    // Re-share the leave policy with a group the viewer isn't in.
    await owner.db.execute(sql`delete from document_acl where document_id = ${leaveDocumentId}`);
    await owner.db
      .execute(sql`insert into document_acl (tenant_id, document_id, principal_type, group_id)
      values (${tenantId}, ${leaveDocumentId}, 'group', ${groupId})`);
    try {
      const res = await viewer.agent.get(`/api/conversations/${conversationId}`).expect(200);
      const answer = (res.body as ConversationDetail).messages[1];
      const leave = answer?.sources.find((s) => s.n === 1);
      expect(leave).toEqual({ n: 1, available: false });
      expect(JSON.stringify(res.body)).not.toContain('Leave policy');
      // The answer text itself is the viewer's own and stays.
      expect(answer?.content).toBe(OFFLINE_ANSWER);
    } finally {
      await owner.db.execute(sql`delete from document_acl where document_id = ${leaveDocumentId}`);
      await owner.db.execute(sql`insert into document_acl (tenant_id, document_id, principal_type)
        values (${tenantId}, ${leaveDocumentId}, 'workspace')`);
    }
  });

  it('is a 404 for an unknown id and a 400 for a malformed one', async () => {
    await viewer.agent.get(`/api/conversations/${crypto.randomUUID()}`).expect(404);
    await viewer.agent.get('/api/conversations/nope').expect(400, /VALIDATION_FAILED/);
  });
});

describe('GET /conversations', () => {
  it('lists your conversations, most recently active first, a page at a time', async () => {
    const agent = (await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer')).agent;
    const a = await ask(agent, 'How long is parental leave?');
    const b = await ask(agent, 'When are expenses paid?');
    await ask(agent, 'And who pays them?', a.conversationId); // a is now the most recent

    const firstPage = await list(agent, '?limit=1');
    expect(firstPage.items.map((c) => c.id)).toEqual([a.conversationId]);
    expect(firstPage.nextCursor).not.toBeNull();
    const secondPage = await list(agent, `?limit=1&cursor=${firstPage.nextCursor ?? ''}`);
    expect(secondPage).toEqual({
      items: [expect.objectContaining({ id: b.conversationId, title: 'When are expenses paid?' })],
      nextCursor: null,
    });
  });

  it('searches titles and messages, with % and _ taken literally', async () => {
    const agent = (await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer')).agent;
    const leave = await ask(agent, 'How long is parental leave?');
    const expenses = await ask(agent, 'When are expenses paid?');
    await ask(agent, 'Is 100% of it reimbursed?', expenses.conversationId);

    const ids = async (q: string) =>
      (await list(agent, `?q=${encodeURIComponent(q)}`)).items.map((c) => c.id);
    expect(await ids('PARENTAL')).toEqual([leave.conversationId]);
    // In a follow-up question, not the title.
    expect(await ids('reimbursed')).toEqual([expenses.conversationId]);
    // In an answer.
    expect((await ids('offline answer')).sort()).toEqual(
      [leave.conversationId, expenses.conversationId].sort(),
    );
    expect(await ids('100%')).toEqual([expenses.conversationId]);
    expect(await ids('%')).toEqual([expenses.conversationId]);
    expect(await ids('_')).toEqual([]);
  });

  it('refuses a cursor it did not make', async () => {
    await viewer.agent.get('/api/conversations?cursor=bogus').expect(400, /INVALID_CURSOR/);
  });
});

describe('DELETE /conversations/:id', () => {
  it('deletes the conversation with its messages, citations and feedback', async () => {
    const { conversationId, messageId } = await ask(viewer.agent, 'How long is parental leave?');
    await viewer.agent
      .put(`/api/messages/${messageId}/feedback`)
      .send({ rating: 'up' })
      .expect(200);

    await viewer.agent
      .delete(`/api/conversations/${conversationId}`)
      .expect(200, { deleted: true });

    await viewer.agent.get(`/api/conversations/${conversationId}`).expect(404);
    const { rows } = await owner.db.execute<{ n: number }>(sql`select
      (select count(*) from messages where conversation_id = ${conversationId})
      + (select count(*) from citations where message_id = ${messageId})
      + (select count(*) from feedback where message_id = ${messageId}) as n`);
    expect(Number(rows[0]?.n)).toBe(0);
  });
});

describe('PUT /messages/:id/feedback', () => {
  it('saves, replaces and removes your rating of an answer', async () => {
    const { conversationId, messageId } = await ask(viewer.agent, 'How long is parental leave?');
    const url = `/api/messages/${messageId}/feedback`;

    await viewer.agent
      .put(url)
      .send({ rating: 'down', reason: 'incomplete', comment: '  Missing the pay.  ' })
      .expect(200, { rating: 'down', reason: 'incomplete', comment: 'Missing the pay.' });
    await viewer.agent.put(url).send({ rating: 'up' }).expect(200, {
      rating: 'up',
      reason: null,
      comment: null,
    });
    const answer = (await detail(viewer.agent, conversationId)).messages[1];
    expect(answer?.feedback).toEqual({ rating: 'up', reason: null, comment: null });
    const { rows } = await owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from feedback where message_id = ${messageId}`,
    );
    expect(rows[0]?.n).toBe(1);

    await viewer.agent.delete(url).expect(200, { deleted: true });
    expect((await detail(viewer.agent, conversationId)).messages[1]?.feedback).toBeNull();
  });

  it('takes a reason or comment only with a thumbs-down', async () => {
    const { messageId } = await ask(viewer.agent, 'How long is parental leave?');
    const url = `/api/messages/${messageId}/feedback`;
    await viewer.agent
      .put(url)
      .send({ rating: 'up', reason: 'wrong' })
      .expect(400, /VALIDATION_FAILED/);
    await viewer.agent.put(url).send({ rating: 'up', comment: 'great' }).expect(400);
    await viewer.agent.put(url).send({ rating: 'meh' }).expect(400);
    await viewer.agent
      .put(url)
      .send({ rating: 'down', comment: 'x'.repeat(1001) })
      .expect(400);
  });

  it('rates answers only, not your questions', async () => {
    const { conversationId } = await ask(viewer.agent, 'How long is parental leave?');
    const question = (await detail(viewer.agent, conversationId)).messages[0];
    await viewer.agent
      .put(`/api/messages/${question?.id ?? ''}/feedback`)
      .send({ rating: 'up' })
      .expect(404, /MESSAGE_NOT_FOUND/);
  });
});
