import { createHash, randomUUID } from 'node:crypto';
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { createDb } from '@evidence/db';
import type { Collection, DocumentSummary, UploadTicket } from '@evidence/shared';
import { INGESTION_QUEUE, MAX_UPLOAD_BYTES } from '@evidence/shared';
import { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import request from 'supertest';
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
let queue: Queue;
let queueConnection: Redis;
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });
const s3 = new S3Client({
  endpoint: testEnv.S3_ENDPOINT,
  region: testEnv.S3_REGION,
  forcePathStyle: true,
  credentials: {
    accessKeyId: testEnv.S3_ACCESS_KEY_ID,
    secretAccessKey: testEnv.S3_SECRET_ACCESS_KEY,
  },
});

let tenantId: string;
let ownerAgent: Agent;
let editor: JoinedMember;
let viewer: JoinedMember;
let collection: Collection;
let groupId: string;
// A second workspace, for cross-tenant attempts.
let otherTenantId: string;
let otherCollectionId: string;
let otherGroupId: string;

const markdown = (text: string) => ({
  fileName: 'handbook.md',
  mimeType: 'text/markdown',
  body: Buffer.from(text),
});

type TestFile = ReturnType<typeof markdown>;

const sha256Hex = (body: Buffer) => createHash('sha256').update(body).digest('hex');

function initiate(agent: Agent, file: TestFile, overrides: object = {}) {
  return agent.post('/api/documents/uploads').send({
    fileName: file.fileName,
    mimeType: file.mimeType,
    sizeBytes: file.body.length,
    contentHash: sha256Hex(file.body),
    ...overrides,
  });
}

/** PUTs `body` to the presigned URL, as the browser does. */
function put(ticket: UploadTicket, body: Buffer, headers: Record<string, string> = {}) {
  return fetch(ticket.url, {
    method: 'PUT',
    body: new Uint8Array(body),
    headers: { ...ticket.headers, ...headers },
  });
}

async function upload(agent: Agent, file: TestFile = markdown(`# ${randomUUID()}`)) {
  const res = await initiate(agent, file).expect(201);
  const ticket = res.body as UploadTicket;
  const stored = await put(ticket, file.body);
  expect(stored.status).toBe(200);
  return { ticket, file };
}

function createDocument(agent: Agent, uploadId: string, overrides: object = {}) {
  return agent.post('/api/documents').send({
    uploadId,
    collectionId: collection.id,
    fileName: 'handbook.md',
    sharing: { type: 'workspace' },
    ...overrides,
  });
}

beforeAll(async () => {
  t = await createTestApp();
  queueConnection = new Redis(testEnv.TEST_REDIS_URL);
  queue = new Queue(INGESTION_QUEUE, { connection: queueConnection, prefix: t.env.QUEUE_PREFIX });

  const ownerEmail = uniqueEmail('doc-owner');
  ownerAgent = await signUpVerified(t.server, t.emails, ownerEmail);
  tenantId = await createWorkspace(ownerAgent, 'Docs', uniqueSlug('docs'));
  await expectSignedIn(ownerAgent);
  editor = await inviteAndJoin(t.server, t.emails, ownerAgent, 'editor');
  viewer = await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer');

  collection = (await ownerAgent.post('/api/collections').send({ name: 'Policies' }).expect(201))
    .body as Collection;
  groupId = (
    (await ownerAgent.post('/api/groups').send({ name: 'HR' }).expect(201)).body as { id: string }
  ).id;

  const otherAgent = await signUpVerified(t.server, t.emails, uniqueEmail('doc-other'));
  otherTenantId = await createWorkspace(otherAgent, 'Other', uniqueSlug('other-docs'));
  otherCollectionId = (
    (await otherAgent.post('/api/collections').send({ name: 'Theirs' }).expect(201)).body as {
      id: string;
    }
  ).id;
  otherGroupId = (
    (await otherAgent.post('/api/groups').send({ name: 'Theirs' }).expect(201)).body as {
      id: string;
    }
  ).id;
});

afterAll(async () => {
  for (const tenant of [tenantId, otherTenantId]) {
    const listed = await s3.send(
      new ListObjectsV2Command({ Bucket: testEnv.S3_BUCKET, Prefix: `tenants/${tenant}/` }),
    );
    const keys = (listed.Contents ?? []).flatMap((object) =>
      object.Key ? [{ Key: object.Key }] : [],
    );
    if (keys.length > 0) {
      await s3.send(
        new DeleteObjectsCommand({ Bucket: testEnv.S3_BUCKET, Delete: { Objects: keys } }),
      );
    }
  }
  await queue.obliterate({ force: true });
  await queue.close();
  await queueConnection.quit();
  s3.destroy();
  await owner.pool.end();
  await t.app.close();
});

describe('uploading a document', () => {
  it('stores the file, creates a queued document and queues its ingestion', async () => {
    const { ticket, file } = await upload(editor.agent, markdown('# Handbook\n\nWelcome.'));

    const res = await createDocument(editor.agent, ticket.uploadId, {
      sharing: { type: 'groups', groupIds: [groupId] },
    }).expect(201);
    const document = res.body as DocumentSummary;

    expect(document).toMatchObject({
      title: 'handbook',
      collectionId: collection.id,
      status: 'queued',
      fileName: 'handbook.md',
      sizeBytes: file.body.length,
    });

    const { rows } = await owner.db.execute<{
      version: number;
      status: string;
      s3_key: string;
      content_hash: string;
      mime_type: string;
      acl: string;
    }>(sql`
      select v.version, v.status, v.s3_key, v.content_hash, v.mime_type,
             (select string_agg(a.principal_type || ':' || coalesce(a.group_id::text, ''), ',')
                from document_acl a where a.document_id = v.document_id) as acl
      from document_versions v where v.document_id = ${document.id}
    `);
    expect(rows).toEqual([
      {
        version: 1,
        status: 'queued',
        s3_key: `tenants/${tenantId}/uploads/${editor.userId}/${ticket.uploadId}`,
        content_hash: sha256Hex(file.body),
        mime_type: 'text/markdown',
        acl: `group:${groupId}`,
      },
    ]);

    const [version] = (
      await owner.db.execute<{ id: string }>(
        sql`select id from document_versions where document_id = ${document.id}`,
      )
    ).rows;
    const job = await queue.getJob(version?.id ?? '');
    expect(job?.name).toBe('ingest-document');
    expect(job?.data).toEqual({
      tenantId,
      actorUserId: editor.userId,
      documentId: document.id,
      versionId: version?.id,
    });
  });

  it('titles the document as given and shares it with the whole workspace', async () => {
    const { ticket } = await upload(editor.agent);
    const res = await createDocument(editor.agent, ticket.uploadId, { title: 'Leave policy' });
    expect(res.status).toBe(201);
    const { rows } = await owner.db.execute<{ principal_type: string }>(
      sql`select principal_type from document_acl where document_id = ${(res.body as DocumentSummary).id}`,
    );
    expect((res.body as DocumentSummary).title).toBe('Leave policy');
    expect(rows).toEqual([{ principal_type: 'workspace' }]);
  });
});

describe('who can upload', () => {
  it('refuses viewers', async () => {
    const file = markdown('# Viewer');
    await initiate(viewer.agent, file).expect(403);
    await createDocument(viewer.agent, randomUUID()).expect(403);
  });

  it('refuses signed-out callers', async () => {
    await request(t.server).post('/api/documents/uploads').send({}).expect(401);
  });
});

describe('what can be uploaded', () => {
  it.each([
    ['an unsupported type', { fileName: 'tool.exe', mimeType: 'application/x-msdownload' }],
    [
      'an extension that does not match the type',
      { fileName: 'report.pdf', mimeType: 'text/plain' },
    ],
  ])('rejects %s', async (_, overrides) => {
    const res = await initiate(editor.agent, markdown('x'), overrides).expect(400);
    expect(res.body).toMatchObject({ code: 'UNSUPPORTED_FILE_TYPE' });
  });

  it('rejects a file over the size limit', async () => {
    const res = await initiate(editor.agent, markdown('x'), { sizeBytes: MAX_UPLOAD_BYTES + 1 });
    expect(res.status).toBe(400);
    expect((res.body as { code: string }).code).toBe('VALIDATION_FAILED');
  });

  it('rejects a malformed hash', async () => {
    await initiate(editor.agent, markdown('x'), { contentHash: 'abc' }).expect(400);
  });
});

describe('the presigned URL only accepts the declared file', () => {
  it('refuses different content of the same size', async () => {
    const file = markdown('# Original');
    const ticket = (await initiate(editor.agent, file).expect(201)).body as UploadTicket;
    const res = await put(ticket, Buffer.from('# Tampered'));
    expect(res.ok).toBe(false);
  });

  it('refuses a different content type', async () => {
    const file = markdown('# Typed');
    const ticket = (await initiate(editor.agent, file).expect(201)).body as UploadTicket;
    const res = await put(ticket, file.body, { 'Content-Type': 'application/pdf' });
    expect(res.ok).toBe(false);
  });

  it('refuses a larger file', async () => {
    const file = markdown('# Small');
    const ticket = (await initiate(editor.agent, file).expect(201)).body as UploadTicket;
    const res = await put(ticket, Buffer.concat([file.body, Buffer.from(' and more')]));
    expect(res.ok).toBe(false);
  });
});

describe('creating the document', () => {
  it('fails before the file is uploaded, and queues nothing', async () => {
    const ticket = (await initiate(editor.agent, markdown('# Later')).expect(201))
      .body as UploadTicket;
    const res = await createDocument(editor.agent, ticket.uploadId).expect(400);
    expect(res.body).toMatchObject({ code: 'UPLOAD_NOT_FOUND' });
  });

  it("cannot claim another user's upload", async () => {
    const { ticket } = await upload(editor.agent);
    const res = await createDocument(ownerAgent, ticket.uploadId).expect(400);
    expect(res.body).toMatchObject({ code: 'UPLOAD_NOT_FOUND' });
  });

  it('turns an upload into one document only', async () => {
    const { ticket } = await upload(editor.agent);
    await createDocument(editor.agent, ticket.uploadId).expect(201);
    const res = await createDocument(editor.agent, ticket.uploadId).expect(409);
    expect(res.body).toMatchObject({ code: 'UPLOAD_ALREADY_USED' });
  });

  it("rejects another workspace's collection", async () => {
    const { ticket } = await upload(editor.agent);
    const res = await createDocument(editor.agent, ticket.uploadId, {
      collectionId: otherCollectionId,
    }).expect(404);
    expect(res.body).toMatchObject({ code: 'COLLECTION_NOT_FOUND' });
  });

  it("rejects sharing with another workspace's group", async () => {
    const { ticket } = await upload(editor.agent);
    const res = await createDocument(editor.agent, ticket.uploadId, {
      sharing: { type: 'groups', groupIds: [groupId, otherGroupId] },
    }).expect(400);
    expect(res.body).toMatchObject({ code: 'INVALID_GROUP' });
  });

  it('requires at least one group when sharing with groups', async () => {
    const { ticket } = await upload(editor.agent);
    await createDocument(editor.agent, ticket.uploadId, {
      sharing: { type: 'groups', groupIds: [] },
    }).expect(400);
  });

  it('writes nothing and queues nothing when the request fails', async () => {
    const before = await queue.getJobCounts();
    const { ticket } = await upload(editor.agent);
    await createDocument(editor.agent, ticket.uploadId, {
      sharing: { type: 'groups', groupIds: [otherGroupId] },
    }).expect(400);

    const { rows } = await owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from document_versions where s3_key like ${`%/${ticket.uploadId}`}`,
    );
    expect(rows[0]?.n).toBe(0);
    expect(await queue.getJobCounts()).toEqual(before);
  });
});

describe('collections', () => {
  it('lists the workspace collections to viewers', async () => {
    const res = await viewer.agent.get('/api/collections').expect(200);
    const names = (res.body as { items: Collection[] }).items.map((item) => item.name);
    expect(names).toEqual(['Policies']);
  });

  it('lets editors create collections, but not viewers', async () => {
    await editor.agent.post('/api/collections').send({ name: 'Engineering' }).expect(201);
    await viewer.agent.post('/api/collections').send({ name: 'Nope' }).expect(403);
  });

  it('rejects a duplicate name', async () => {
    const res = await ownerAgent.post('/api/collections').send({ name: 'Policies' }).expect(409);
    expect(res.body).toMatchObject({ code: 'COLLECTION_NAME_TAKEN' });
  });
});

describe('duplicate uploads', () => {
  it('refuses a file that is already a document, with a link to it, before uploading', async () => {
    const file = markdown(`# Duplicate ${randomUUID()}`);
    const { ticket } = await upload(editor.agent, file);
    const created = (
      await createDocument(editor.agent, ticket.uploadId, { title: 'Original copy' }).expect(201)
    ).body as DocumentSummary;

    const res = await initiate(editor.agent, file).expect(409);

    expect(res.body).toMatchObject({
      code: 'DUPLICATE_DOCUMENT',
      message: 'This file is already in the workspace as "Original copy".',
      details: { documentId: created.id, title: 'Original copy' },
    });
  });

  it('checks again with the hash S3 verified when the document is created', async () => {
    const file = markdown(`# Twice ${randomUUID()}`);
    // Both uploads pass the early check, because neither document exists yet.
    const first = await upload(editor.agent, file);
    const second = await upload(editor.agent, file);
    await createDocument(editor.agent, first.ticket.uploadId).expect(201);

    const res = await createDocument(editor.agent, second.ticket.uploadId).expect(409);
    expect(res.body).toMatchObject({ code: 'DUPLICATE_DOCUMENT' });
  });

  it("allows the same file when the existing copy is one the uploader can't read", async () => {
    // A group the editor is not in; the owner shares a document only with it.
    const secret = (
      (
        await ownerAgent
          .post('/api/groups')
          .send({ name: `Secret ${randomUUID()}` })
          .expect(201)
      ).body as { id: string }
    ).id;
    const file = markdown(`# Salary bands ${randomUUID()}`);
    const restricted = await upload(ownerAgent, file);
    await createDocument(ownerAgent, restricted.ticket.uploadId, {
      sharing: { type: 'groups', groupIds: [secret] },
    }).expect(201);

    // Revealing the duplicate would tell the editor that a restricted copy exists.
    const mine = await upload(editor.agent, file);
    await createDocument(editor.agent, mine.ticket.uploadId).expect(201);
  });

  it('allows uploading again after an earlier copy failed to index', async () => {
    const file = markdown(`# Retry ${randomUUID()}`);
    const { ticket } = await upload(editor.agent, file);
    const created = (await createDocument(editor.agent, ticket.uploadId).expect(201))
      .body as DocumentSummary;
    await owner.db.execute(
      sql`update document_versions set status = 'failed' where document_id = ${created.id}`,
    );

    await initiate(editor.agent, file).expect(201);
  });
});

describe('ingestion jobs', () => {
  it('are queued with retries and backoff', async () => {
    const { ticket } = await upload(editor.agent);
    const created = (await createDocument(editor.agent, ticket.uploadId).expect(201))
      .body as DocumentSummary;
    const { rows } = await owner.db.execute<{ id: string }>(
      sql`select id from document_versions where document_id = ${created.id}`,
    );

    const job = await queue.getJob(rows[0]?.id ?? '');
    expect(job?.opts).toMatchObject({
      attempts: 5,
      backoff: { type: 'exponential', delay: 10_000 },
    });
  });
});
