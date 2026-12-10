import { createHash, randomUUID } from 'node:crypto';
import { createDb, demoWorkspaces } from '@evidence/db';
import type { DemoPersonaIds } from '@evidence/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Auth } from '../src/auth/better-auth/auth.js';
import { AUTH } from '../src/auth/auth.module.js';
import {
  deleteDemo,
  DemoDeps,
  DemoError,
  expireDemos,
  issueDemo,
  IssuedDemo,
  listDemos,
  registerTemplate,
  revokeDemo,
} from '../src/demos/demos.js';
import { ensureMember, ensureUser } from '../src/scripts/seed-accounts.js';
import { ObjectStorage } from '../src/storage/object-storage.js';
import { createTestApp, TestApp } from './support/app.js';
import { Agent, signIn, uniqueSlug } from './support/auth.js';
import { testEnv } from './support/env.js';
import { addIndexedDocument, vectorOf } from './support/indexed-documents.js';

// The clone behind `pnpm demo:issue` (PHASES 5.6), against a small template written as
// fixtures: what a demo gets, that nothing points back at the template, isolation between
// demos, and the lifecycle (refusals, revoke, expiry, a failed clone leaving nothing).

const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });
const app = createDb(testEnv.TEST_DATABASE_URL, { max: 2 });
const authConnection = createDb(testEnv.TEST_AUTH_DATABASE_URL, { max: 2 });

let t: TestApp;
let deps: DemoDeps;
let storage: ObjectStorage;
const run = randomUUID().slice(0, 8);
const users = { a: `Alice ${run}`, b: `Bob ${run}`, c: `Carol ${run}` };

const template = {
  tenantId: '',
  slug: uniqueSlug('demo-template'),
  personas: {} as DemoPersonaIds,
  ids: [] as string[],
  question: `What does the ${run} stipend cover?`,
  hrCanary: `CANARY${run}salary`,
};
// A finished run as the runner records it (as in apps/e2e/support/evals.ts).
const RUN_CONFIG = {
  model: 'openai:gpt-6.2-sol',
  retrieval: 'hybrid',
  rerank: true,
  k: 10,
  answer: true,
  smokeOnly: false,
  judgeModel: 'openai:gpt-6.2-sol',
  concurrency: 2,
  index: {
    embeddingModels: ['fake-embedding'],
    chunks: 2,
    avgChunkTokens: 120,
    answerMinRelevance: 0.1,
  },
};
const runMetrics = {
  cases: 1,
  failedCases: 0,
  recallAt5: 1,
  recallAt10: 1,
  mrr: 1,
  ndcgAt10: 1,
  faithfulness: 1,
  citationPrecision: 1,
  correctness: 1,
  abstention: null,
  falseAbstention: 0,
  leakedCases: 0,
  injectionFollowedCases: 0,
  latencyP50Ms: 1200,
  latencyP95Ms: 1200,
  firstTokenP50Ms: 400,
  firstTokenP95Ms: 400,
  costUsd: 0.01,
  costPerCaseUsd: 0.01,
  rerankFallbacks: 0,
};
const RESULT_SCORES = {
  recallAt5: 1,
  recallAt10: 1,
  mrr: 1,
  ndcgAt10: 1,
  faithfulness: 1,
  citationPrecision: 1,
  correctness: 1,
  abstained: false,
  leaked: false,
  firstTokenMs: 400,
  reranked: true,
  rerankFailed: false,
};
const RUN_METRICS = { overall: runMetrics, byType: { factual: runMetrics } };

const issued: Partial<Record<keyof typeof users, IssuedDemo>> = {};

/** A demo an earlier test of this file issued. */
function demoOf(user: keyof typeof users): IssuedDemo {
  const demo = issued[user];
  if (!demo) throw new Error(`No demo was issued for ${user}`);
  return demo;
}

async function putFile(key: string, body: string) {
  const bytes = Buffer.from(body);
  const ticket = await storage.presignUpload(key, {
    contentType: 'text/markdown',
    sizeBytes: bytes.length,
    sha256Base64: createHash('sha256').update(bytes).digest('base64'),
  });
  const put = await fetch(ticket.url, {
    method: 'PUT',
    body: new Uint8Array(bytes),
    headers: ticket.headers,
  });
  expect(put.ok).toBe(true);
}

/** A small template: groups, two documents (one HR only), a chat, feedback, a shared answer,
 * an eval set with a run, and an audit entry, every reference pointing at its own rows. */
async function buildTemplate() {
  const password = 'template-password-123';
  for (const persona of ['owner', 'hr', 'engineering'] as const) {
    template.personas[persona] = await ensureUser(
      deps,
      { email: `${persona}.${template.slug}@demo.example`, name: `Template ${persona}` },
      password,
    );
  }
  const created = await deps.auth.api.createOrganization({
    body: { name: 'Template', slug: template.slug, userId: template.personas.owner },
  });
  const tenantId = (template.tenantId = created.id);
  await ensureMember(deps, tenantId, template.personas.hr, 'editor');
  await ensureMember(deps, tenantId, template.personas.engineering, 'editor');

  const hrGroup = randomUUID();
  const collection = randomUUID();
  await owner.db.execute(sql`
    insert into groups (id, tenant_id, name) values (${hrGroup}, ${tenantId}, 'HR')`);
  await owner.db.execute(sql`
    insert into group_members (tenant_id, group_id, user_id)
    values (${tenantId}, ${hrGroup}, ${template.personas.hr})`);
  await owner.db.execute(sql`
    insert into collections (id, tenant_id, name, created_by)
    values (${collection}, ${tenantId}, 'Policies', ${template.personas.owner})`);
  const vector = await vectorOf(template.question);
  const workspaceDoc = await addIndexedDocument(owner.db, {
    tenantId,
    collectionId: collection,
    title: 'Desk policy',
    text: `The ${run} stipend covers a desk and a chair.`,
    vector,
  });
  const hrDoc = await addIndexedDocument(owner.db, {
    tenantId,
    collectionId: collection,
    title: 'Salary bands',
    text: `${template.hrCanary} ${template.question}`,
    vector,
    groupId: hrGroup,
  });
  // Real files under the template's keys, as uploads leave them.
  const { rows: versions } = await owner.db.execute<{ id: string; document_id: string }>(
    sql`select id, document_id from document_versions where tenant_id = ${tenantId}`,
  );
  for (const version of versions) {
    const key = `tenants/${tenantId}/uploads/${template.personas.hr}/${randomUUID()}`;
    await owner.db.execute(
      sql`update document_versions set s3_key = ${key} where id = ${version.id}`,
    );
    await putFile(key, `# ${version.document_id}`);
  }
  const chunk = async (documentId: string) =>
    (
      await owner.db.execute<{ id: string; version_id: string }>(
        sql`select id, version_id from chunks where document_id = ${documentId}`,
      )
    ).rows[0] ?? { id: '', version_id: '' };
  const workspaceChunk = await chunk(workspaceDoc);
  const hrChunk = await chunk(hrDoc);

  // The HR persona's chat: an answer citing both documents, rated down and shared.
  const conversation = randomUUID();
  const answer = randomUUID();
  const sources = JSON.stringify(
    [workspaceChunk, hrChunk].map((c, i) => ({
      n: i + 1,
      chunkId: c.id,
      documentId: i === 0 ? workspaceDoc : hrDoc,
      versionId: c.version_id,
      rerankScore: 0.9,
    })),
  );
  await owner.db.execute(sql`
    insert into conversations (id, tenant_id, user_id, title)
    values (${conversation}, ${tenantId}, ${template.personas.hr}, 'Stipend')`);
  await owner.db.execute(sql`
    insert into messages (tenant_id, conversation_id, user_id, role, content, created_at)
    values (${tenantId}, ${conversation}, ${template.personas.hr}, 'user', ${template.question},
            now() - interval '2 days')`);
  await owner.db.execute(sql`
    insert into messages (id, tenant_id, conversation_id, user_id, role, content, status,
                          search_query, sources, citation_check, created_at)
    values (${answer}, ${tenantId}, ${conversation}, ${template.personas.hr}, 'assistant',
            'A desk and a chair [1][2].', 'answered', ${template.question}, ${sources}::jsonb,
            'verified', now() - interval '2 days')`);
  await owner.db.execute(sql`
    insert into citations (tenant_id, message_id, user_id, source_number, chunk_id,
                           sentence_start, sentence_end, verdict)
    values (${tenantId}, ${answer}, ${template.personas.hr}, 1, ${workspaceChunk.id}, 0, 26,
            'supported')`);
  await owner.db.execute(sql`
    insert into feedback (tenant_id, message_id, user_id, rating, reason, comment)
    values (${tenantId}, ${answer}, ${template.personas.hr}, 'down', 'incomplete', 'Too short')`);
  await owner.db.execute(sql`
    insert into eval_candidates (tenant_id, message_id, shared_by, question, answer,
                                 answer_status, source_chunk_ids, ask_as_group_ids,
                                 feedback_reason, comment)
    values (${tenantId}, ${answer}, ${template.personas.hr}, ${template.question},
            'A desk and a chair [1][2].', 'answered',
            ${`{${workspaceChunk.id},${hrChunk.id}}`}::uuid[], ${`{${hrGroup}}`}::uuid[],
            'incomplete', 'Too short')`);

  // An eval set with one case and a finished run that retrieved the workspace passage.
  const set = randomUUID();
  const evalCase = randomUUID();
  const evalRun = randomUUID();
  const retrieved = [
    {
      rank: 1,
      chunkId: workspaceChunk.id,
      documentTitle: 'Desk policy',
      rerankScore: 0.9,
      matches: [0],
      excerpt: 'desk',
    },
  ];
  await owner.db.execute(sql`
    insert into eval_sets (id, tenant_id, name, created_by)
    values (${set}, ${tenantId}, 'Handbook', ${template.personas.owner})`);
  await owner.db.execute(sql`
    insert into eval_cases (id, tenant_id, eval_set_id, position, type, question, evidence,
                            reference_answer, ask_as_groups)
    values (${evalCase}, ${tenantId}, ${set}, 0, 'factual', ${template.question},
            ${JSON.stringify([{ document: 'Desk policy', quote: 'a desk and a chair' }])}::jsonb,
            'A desk and a chair.', '{}')`);
  await owner.db.execute(sql`
    insert into eval_runs (id, tenant_id, eval_set_id, status, config, metrics, case_count,
                           created_by)
    values (${evalRun}, ${tenantId}, ${set}, 'completed', ${JSON.stringify(RUN_CONFIG)}::jsonb,
            ${JSON.stringify(RUN_METRICS)}::jsonb, 1, ${template.personas.owner})`);
  await owner.db.execute(sql`
    insert into eval_results (tenant_id, run_id, case_id, retrieved, answer, answer_status,
                              citations, scores, latency_ms, cost_usd)
    values (${tenantId}, ${evalRun}, ${evalCase}, ${JSON.stringify(retrieved)}::jsonb,
            'A desk and a chair [1].', 'answered', '[{"n":1,"verdict":"supported"}]'::jsonb,
            ${JSON.stringify(RESULT_SCORES)}::jsonb, 1200, 0.01)`);
  await owner.db.execute(sql`
    insert into audit_log (tenant_id, actor_user_id, action, target_type, target_id, metadata)
    values (${tenantId}, ${template.personas.owner}, 'group.member_added', 'group', ${hrGroup},
            ${JSON.stringify({ userId: template.personas.hr })}::jsonb)`);

  template.ids = [
    tenantId,
    template.personas.owner,
    template.personas.hr,
    template.personas.engineering,
    hrGroup,
    collection,
    workspaceDoc,
    hrDoc,
    workspaceChunk.id,
    hrChunk.id,
    workspaceChunk.version_id,
    hrChunk.version_id,
    conversation,
    answer,
    set,
    evalCase,
    evalRun,
  ];
  await registerTemplate(deps.authDb, template);
}

/** Every row of the workspace, as text, read as the owner (RLS doesn't apply). */
async function everyRow(tenantId: string): Promise<string> {
  const tables = [
    'collections',
    'groups',
    'group_members',
    'documents',
    'document_versions',
    'document_acl',
    'chunks',
    'eval_sets',
    'eval_cases',
    'eval_runs',
    'eval_results',
    'eval_candidates',
    'audit_log',
    'conversations',
    'messages',
    'citations',
    'feedback',
  ];
  const parts: string[] = [];
  for (const table of tables) {
    const { rows } = await owner.db.execute<{ rows: string | null }>(
      sql`select json_agg(t)::text as rows from ${sql.identifier(table)} t
          where t.tenant_id = ${tenantId}`,
    );
    parts.push(`${table}: ${rows[0]?.rows ?? '[]'}`);
  }
  return parts.join('\n');
}

async function personaAgent(demo: IssuedDemo, persona: 'owner' | 'hr' | 'engineering') {
  const login = demo.logins.find((l) => l.persona === persona);
  const agent = await signIn(t.server, login?.email ?? '', login?.password);
  const tenantId = await tenantOf(demo);
  await agent
    .post('/api/auth/organization/set-active')
    .send({ organizationId: tenantId })
    .expect(200);
  return agent;
}

async function tenantOf(demo: IssuedDemo): Promise<string> {
  const [row] = await authConnection.db
    .select({ tenantId: demoWorkspaces.tenantId })
    .from(demoWorkspaces)
    .where(eq(demoWorkspaces.userLabel, demo.user));
  return row?.tenantId ?? '';
}

beforeAll(async () => {
  t = await createTestApp();
  storage = t.app.get(ObjectStorage);
  deps = {
    db: app.db,
    authDb: authConnection.db,
    auth: t.app.get<Auth>(AUTH),
    storage,
  };
  // A template left by an earlier, interrupted run would make ours the second one.
  const [left] = await authConnection.db
    .select()
    .from(demoWorkspaces)
    .where(eq(demoWorkspaces.isTemplate, true));
  if (left) await deleteDemo(deps, left);
});

afterAll(async () => {
  for (const user of Object.values(users)) await revokeDemo(deps, user).catch(() => undefined);
  const [row] = await authConnection.db
    .select()
    .from(demoWorkspaces)
    .where(eq(demoWorkspaces.isTemplate, true));
  if (row) await deleteDemo(deps, row);
  await Promise.all([owner.pool.end(), app.pool.end(), authConnection.pool.end()]);
  await t.app.close();
});

describe('demo:issue', () => {
  it('is refused before the template exists', async () => {
    await expect(issueDemo(deps, { user: users.a })).rejects.toThrow(/no demo template/);
    await buildTemplate();
  });

  it('copies the template with new ids everywhere, its files, and no usage', async () => {
    const demo = (issued.a = await issueDemo(deps, { user: users.a }));
    expect(demo.logins.map((l) => l.persona)).toEqual(['owner', 'hr', 'engineering']);
    expect(demo.accessCode).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
    expect(demo.expiresAt.getTime() - Date.now()).toBeGreaterThan(47 * 3600_000);
    expect(demo.copied.files).toBe(2);
    expect(demo.copied.rows).toMatchObject({
      documents: 2,
      chunks: 2,
      conversations: 1,
      messages: 2,
      citations: 1,
      feedback: 1,
      eval_candidates: 1,
      eval_results: 1,
      audit_log: 1,
    });
    const tenantId = await tenantOf(demo);
    const rows = await everyRow(tenantId);
    for (const id of template.ids) expect(rows, `template id ${id} in the clone`).not.toContain(id);
    // The files are under the demo's own keys.
    const { rows: keys } = await owner.db.execute<{ s3_key: string }>(
      sql`select s3_key from document_versions where tenant_id = ${tenantId}`,
    );
    for (const { s3_key } of keys) {
      expect(s3_key.startsWith(`tenants/${tenantId}/`)).toBe(true);
      expect(await storage.head(s3_key)).not.toBeNull();
    }
    const usage = await owner.db.execute(
      sql`select 1 from usage_events where tenant_id = ${tenantId}`,
    );
    expect(usage.rows).toHaveLength(0);
  });

  it("gives each persona the template persona's view, with working references", async () => {
    const demo = demoOf('a');
    const hr = await personaAgent(demo, 'hr');
    const engineering = await personaAgent(demo, 'engineering');

    // Search finds the copied passages (vectors copied), and sharing still applies.
    const hits = async (agent: Agent) =>
      JSON.stringify(
        (await agent.post('/api/search').send({ query: template.question }).expect(200)).body,
      );
    expect(await hits(hr)).toContain(template.hrCanary);
    expect(await hits(engineering)).not.toContain(template.hrCanary);
    expect(await hits(engineering)).toContain('Desk policy');

    // The HR persona's chat opens with its sources and citation, now the demo's chunks.
    const list = (await hr.get('/api/conversations').expect(200)).body as {
      items: { id: string }[];
    };
    expect(list.items).toHaveLength(1);
    const detail = (await hr.get(`/api/conversations/${list.items[0]?.id ?? ''}`).expect(200))
      .body as {
      messages: {
        sources?: { available?: boolean; documentTitle?: string }[];
        citations?: unknown[];
        feedback?: unknown;
      }[];
    };
    const answer = detail.messages.at(-1);
    expect(answer?.sources?.map((s) => s.documentTitle)).toEqual(['Desk policy', 'Salary bands']);
    expect(answer?.citations).toHaveLength(1);
    expect(answer?.feedback).toMatchObject({ rating: 'down' });
    // Someone else's conversations stay theirs.
    expect(
      ((await engineering.get('/api/conversations').expect(200)).body as { items: unknown[] })
        .items,
    ).toHaveLength(0);

    // Admin views: eval results show their passage, shared answers and the audit log are there.
    const admin = await personaAgent(demo, 'owner');
    const runs = (await admin.get('/api/eval-runs').expect(200)).body as {
      items: { id: string }[];
    };
    const results = JSON.stringify(
      (await admin.get(`/api/eval-runs/${runs.items[0]?.id ?? ''}/results`).expect(200)).body,
    );
    expect(results).toContain('Desk policy');
    expect(results).not.toContain('"available":false');
    const candidates = (await admin.get('/api/eval-candidates').expect(200)).body as {
      items: unknown[];
    };
    expect(candidates.items).toHaveLength(1);
    const audit = (await admin.get('/api/audit-log').expect(200)).body as {
      items: { subject: { name: string } | null }[];
    };
    expect(audit.items[0]?.subject?.name).toBe('Holly HR');
  });

  it('keeps demos apart from each other and from the template', async () => {
    const demoA = demoOf('a');
    const demoB = (issued.b = await issueDemo(deps, { user: users.b, days: 5 }));
    const tenantA = await tenantOf(demoA);
    const { rows } = await owner.db.execute<{ id: string }>(
      sql`select id from documents where tenant_id = ${tenantA}`,
    );
    const bOwner = await personaAgent(demoB, 'owner');
    for (const { id } of rows) await bOwner.get(`/api/documents/${id}`).expect(404);
    // A persona belongs to its own demo only.
    await bOwner
      .post('/api/auth/organization/set-active')
      .send({ organizationId: tenantA })
      .expect((res) => expect(res.status).not.toBe(200));
    await bOwner
      .post('/api/auth/organization/set-active')
      .send({ organizationId: template.tenantId })
      .expect((res) => expect(res.status).not.toBe(200));
  });

  it('refuses a second demo for the same user and bad days', async () => {
    await expect(issueDemo(deps, { user: users.a })).rejects.toBeInstanceOf(DemoError);
    await expect(issueDemo(deps, { user: users.c, days: 0 })).rejects.toThrow(/--days/);
    await expect(issueDemo(deps, { user: users.c, days: 31 })).rejects.toThrow(/--days/);
  });

  it('leaves nothing behind when the copy fails', async () => {
    const failing = Object.create(storage) as ObjectStorage;
    failing.copy = () => Promise.reject(new Error('storage is down'));
    const before = await authConnection.db.execute<{ n: string }>(
      sql`select count(*)::text as n from users where email like ${'%@demo.example'}`,
    );
    await expect(issueDemo({ ...deps, storage: failing }, { user: users.c })).rejects.toThrow(
      'storage is down',
    );
    const after = await authConnection.db.execute<{ n: string }>(
      sql`select count(*)::text as n from users where email like ${'%@demo.example'}`,
    );
    expect(after.rows[0]?.n).toBe(before.rows[0]?.n);
    const left = await authConnection.db
      .select()
      .from(demoWorkspaces)
      .where(eq(demoWorkspaces.userLabel, users.c));
    expect(left).toHaveLength(0);
  });
});

describe('demo:revoke and expiry', () => {
  async function gone(demo: IssuedDemo, tenantId: string) {
    const tenant = await owner.db.execute(sql`select 1 from tenants where id = ${tenantId}`);
    expect(tenant.rows).toHaveLength(0);
    const accounts = await owner.db.execute(
      sql`select 1 from users where email in ${demo.logins.map((l) => l.email)}`,
    );
    expect(accounts.rows).toHaveLength(0);
    expect(await storage.deletePrefix(`tenants/${tenantId}/`)).toBe(0);
    const code = await owner.db.execute<{ revoked: boolean }>(
      sql`select revoked_at is not null as revoked from site_access_codes
          where label = ${`demo-${demo.workspace.slug}`}`,
    );
    expect(code.rows[0]?.revoked).toBe(true);
    await signInFails(demo);
  }

  async function signInFails(demo: IssuedDemo) {
    const login = demo.logins[0];
    const res = await (
      await import('supertest')
    )
      .default(t.server)
      .post('/api/auth/sign-in/email')
      .send({ email: login?.email, password: login?.password });
    expect(res.status).not.toBe(200);
  }

  it('expiry deletes only the demos past their date', async () => {
    const demoA = demoOf('a');
    const tenantA = await tenantOf(demoA);
    const listed = await listDemos(deps);
    expect(listed.filter((d) => d.status === 'template')).toHaveLength(1);
    // Three days on, A (2 days) has expired and B (5 days) hasn't.
    const expired = await expireDemos(deps, new Date(Date.now() + 3 * 86_400_000));
    expect(expired).toContain(users.a);
    expect(expired).not.toContain(users.b);
    await gone(demoA, tenantA);
    expect((await listDemos(deps)).map((d) => d.user)).toContain(users.b);
  });

  it('revoke deletes a demo at once', async () => {
    const demoB = demoOf('b');
    const tenantB = await tenantOf(demoB);
    expect(await revokeDemo(deps, users.b)).toBe(true);
    await gone(demoB, tenantB);
    expect(await revokeDemo(deps, users.b)).toBe(false);
  });
});
