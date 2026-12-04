import { createHash, randomUUID } from 'node:crypto';
import {
  DeleteObjectsCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { createDb } from '@evidence/db';
import type {
  Collection,
  DocumentChunk,
  DocumentDetail,
  DocumentSummary,
  UploadTicket,
} from '@evidence/shared';
import { DOCUMENT_ACL_QUEUE, INGESTION_QUEUE, MAX_UPLOAD_BYTES } from '@evidence/shared';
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
let aclQueue: Queue;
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
/** The only member of the "secret" groups: uploads documents the others can't read. */
let insider: JoinedMember;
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
  aclQueue = new Queue(DOCUMENT_ACL_QUEUE, {
    connection: queueConnection,
    prefix: t.env.QUEUE_PREFIX,
  });

  const ownerEmail = uniqueEmail('doc-owner');
  ownerAgent = await signUpVerified(t.server, t.emails, ownerEmail);
  tenantId = await createWorkspace(ownerAgent, 'Docs', uniqueSlug('docs'));
  await expectSignedIn(ownerAgent);
  editor = await inviteAndJoin(t.server, t.emails, ownerAgent, 'editor');
  viewer = await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer');
  insider = await inviteAndJoin(t.server, t.emails, ownerAgent, 'editor');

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
  await aclQueue.obliterate({ force: true });
  await aclQueue.close();
  // Its versions stay `queued` (no worker runs here); left behind, they would pile up in the
  // shared test database and crowd the stale-version sweep tests out of its row limit.
  await owner.db.execute(sql`delete from tenants where id in ${[tenantId, otherTenantId]}`);
  await queueConnection.quit();
  s3.destroy();
  await owner.pool.end();
  await t.app.close();
});

describe('uploading a document', () => {
  it('stores the file, creates a queued document and queues its ingestion', async () => {
    const { ticket, file } = await upload(editor.agent, markdown('# Handbook\n\nWelcome.'));

    const res = await createDocument(editor.agent, ticket.uploadId, {
      sharing: { type: 'restricted', groupIds: [groupId], userIds: [editor.userId] },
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
             (select string_agg(a.principal_type || ':' || coalesce(a.group_id, a.user_id)::text,
                                ',' order by a.principal_type)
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
        acl: `group:${groupId},user:${editor.userId}`,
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
      sharing: { type: 'restricted', groupIds: [groupId, otherGroupId], userIds: [editor.userId] },
    }).expect(400);
    expect(res.body).toMatchObject({ code: 'INVALID_GROUP' });
  });

  it('requires at least one group or person when sharing is restricted', async () => {
    const { ticket } = await upload(editor.agent);
    await createDocument(editor.agent, ticket.uploadId, {
      sharing: { type: 'restricted', groupIds: [], userIds: [] },
    }).expect(400);
  });

  it("rejects sharing with someone who isn't a member of the workspace", async () => {
    const outsider = randomUUID();
    const { ticket } = await upload(editor.agent);
    const res = await createDocument(editor.agent, ticket.uploadId, {
      sharing: { type: 'restricted', userIds: [editor.userId, outsider] },
    }).expect(400);
    expect(res.body).toMatchObject({ code: 'INVALID_USER' });
  });

  it('refuses sharing that leaves out the uploader', async () => {
    const { ticket } = await upload(editor.agent);
    const res = await createDocument(editor.agent, ticket.uploadId, {
      sharing: { type: 'restricted', groupIds: [groupId], userIds: [viewer.userId] },
    }).expect(400);
    expect(res.body).toMatchObject({ code: 'SHARING_EXCLUDES_YOU' });
  });

  it('writes nothing and queues nothing when the request fails', async () => {
    const before = await queue.getJobCounts();
    const { ticket } = await upload(editor.agent);
    await createDocument(editor.agent, ticket.uploadId, {
      sharing: { type: 'restricted', groupIds: [otherGroupId], userIds: [editor.userId] },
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
    // A group only the insider is in; they share a document only with it.
    const secret = (
      (
        await ownerAgent
          .post('/api/groups')
          .send({ name: `Secret ${randomUUID()}` })
          .expect(201)
      ).body as { id: string }
    ).id;
    await ownerAgent.put(`/api/groups/${secret}/members/${insider.userId}`).expect(200);
    const file = markdown(`# Salary bands ${randomUUID()}`);
    const restricted = await upload(insider.agent, file);
    await createDocument(insider.agent, restricted.ticket.uploadId, {
      sharing: { type: 'restricted', groupIds: [secret] },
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

/** Uploads a small unique file and creates its document. */
async function newDocument(agent: Agent, overrides: object = {}): Promise<DocumentSummary> {
  const { ticket } = await upload(agent);
  return (await createDocument(agent, ticket.uploadId, overrides).expect(201))
    .body as DocumentSummary;
}

async function latestVersion(documentId: string) {
  const { rows } = await owner.db.execute<{ id: string; s3_key: string }>(
    sql`select id, s3_key from document_versions where document_id = ${documentId}
        order by version desc limit 1`,
  );
  const [row] = rows;
  if (!row) throw new Error(`No version for ${documentId}`);
  return row;
}

interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

describe('reading documents', () => {
  let shared: DocumentSummary;
  let restricted: DocumentSummary;
  let library: Collection;

  beforeAll(async () => {
    library = (
      await editor.agent
        .post('/api/collections')
        .send({ name: `Library ${randomUUID()}` })
        .expect(201)
    ).body as Collection;
    shared = await newDocument(editor.agent, {
      title: 'Shared handbook',
      collectionId: library.id,
    });
    // Shared only with a group only the insider is in (not the editor, viewer or owner).
    const secret = (
      (
        await ownerAgent
          .post('/api/groups')
          .send({ name: `Board ${randomUUID()}` })
          .expect(201)
      ).body as { id: string }
    ).id;
    await ownerAgent.put(`/api/groups/${secret}/members/${insider.userId}`).expect(200);
    restricted = await newDocument(insider.agent, {
      title: 'Board minutes',
      collectionId: library.id,
      sharing: { type: 'restricted', groupIds: [secret] },
    });
  });

  it('lists only documents the caller can read, newest first', async () => {
    const res = await viewer.agent
      .get('/api/documents')
      .query({ collectionId: library.id })
      .expect(200);
    expect((res.body as Page<DocumentSummary>).items.map((d) => d.title)).toEqual([
      'Shared handbook',
    ]);

    const asOwnerOfSecret = await ownerAgent
      .get('/api/documents')
      .query({ collectionId: library.id })
      .expect(200);
    // The owner isn't in the group: sharing, not role, decides.
    expect((asOwnerOfSecret.body as Page<DocumentSummary>).items.map((d) => d.title)).toEqual([
      'Shared handbook',
    ]);
  });

  it.each([
    ['get', (id: string) => editor.agent.get(`/api/documents/${id}`)],
    ['chunks', (id: string) => editor.agent.get(`/api/documents/${id}/chunks`)],
    ['retry', (id: string) => editor.agent.post(`/api/documents/${id}/retry`)],
    ['delete', (id: string) => editor.agent.delete(`/api/documents/${id}`)],
  ])("hides a document the caller can't read: %s is 404", async (_, call) => {
    const res = await call(restricted.id).expect(404);
    expect(res.body).toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
  });

  it("doesn't find another workspace's document", async () => {
    const documentId = randomUUID();
    await owner.db.execute(sql`
      insert into documents (id, tenant_id, collection_id, title)
      values (${documentId}, ${otherTenantId}, ${otherCollectionId}, 'Theirs')`);
    await editor.agent.get(`/api/documents/${documentId}`).expect(404);
    await editor.agent.delete(`/api/documents/${documentId}`).expect(404);
  });

  it('filters by status and pages with a cursor', async () => {
    const failed = await newDocument(editor.agent, { collectionId: library.id });
    await owner.db.execute(
      sql`update document_versions set status = 'failed', error = 'Bad file'
          where document_id = ${failed.id}`,
    );

    const byStatus = await editor.agent
      .get('/api/documents')
      .query({ collectionId: library.id, status: 'failed' })
      .expect(200);
    expect((byStatus.body as Page<DocumentSummary>).items).toEqual([
      expect.objectContaining({ id: failed.id, status: 'failed', error: 'Bad file' }),
    ]);

    const first = await editor.agent
      .get('/api/documents')
      .query({ collectionId: library.id, limit: 1 })
      .expect(200);
    const second = await editor.agent
      .get('/api/documents')
      .query({
        collectionId: library.id,
        limit: 1,
        cursor: (first.body as Page<unknown>).nextCursor,
      })
      .expect(200);
    expect((first.body as Page<DocumentSummary>).items[0]?.id).toBe(failed.id);
    expect((second.body as Page<DocumentSummary>).items[0]?.id).toBe(shared.id);
  });

  it("reports the worker's progress while a document is being indexed", async () => {
    const doc = await newDocument(editor.agent, { collectionId: library.id });
    const version = await latestVersion(doc.id);
    await (await queue.getJob(version.id))?.updateProgress({ stage: 'embedding', percent: 40 });

    const res = await editor.agent.get(`/api/documents/${doc.id}`).expect(200);
    expect((res.body as DocumentDetail).progress).toEqual({ stage: 'embedding', percent: 40 });
  });

  it('shows the versions and who the document is shared with', async () => {
    const res = await editor.agent.get(`/api/documents/${shared.id}`).expect(200);
    const detail = res.body as DocumentDetail;

    expect(detail).toMatchObject({
      title: 'Shared handbook',
      collectionName: library.name,
      sharing: { type: 'workspace' },
      currentVersionId: null,
    });
    expect(detail.versions).toEqual([
      expect.objectContaining({ version: 1, status: 'queued', fileName: 'handbook.md' }),
    ]);

    // Shared with a group the editor is in: the detail names the group.
    const name = `Readers ${randomUUID()}`;
    const readers = (
      (await ownerAgent.post('/api/groups').send({ name }).expect(201)).body as { id: string }
    ).id;
    await ownerAgent.put(`/api/groups/${readers}/members/${editor.userId}`).expect(200);
    const grouped = await newDocument(editor.agent, {
      sharing: { type: 'restricted', groupIds: [readers], userIds: [viewer.userId] },
    });
    const groupedDetail = await editor.agent.get(`/api/documents/${grouped.id}`).expect(200);
    expect((groupedDetail.body as DocumentDetail).sharing).toEqual({
      type: 'restricted',
      groups: [{ id: readers, name }],
      users: [{ id: viewer.userId, name: expect.any(String) as string }],
    });
  });

  it("pages through the current version's chunks in order", async () => {
    const version = await latestVersion(shared.id);
    await owner.db.execute(sql`
      insert into chunks (tenant_id, document_id, version_id, chunk_index, text, text_hash,
                          token_count, char_start, char_end, embedding, embedding_model,
                          allowed_principals, heading_path, page_start, page_end)
      select ${tenantId}, ${shared.id}, ${version.id}, i, 'Chunk ' || i, repeat('a', 64), 2,
             i * 10, i * 10 + 5, array_fill(0.1::real, array[1536])::vector, 'test',
             array['workspace'], array['Handbook'], null, null
      from generate_series(0, 2) as i`);
    await owner.db.execute(
      sql`update documents set current_version_id = ${version.id} where id = ${shared.id}`,
    );

    const first = await viewer.agent
      .get(`/api/documents/${shared.id}/chunks`)
      .query({ limit: 2 })
      .expect(200);
    const rest = await viewer.agent
      .get(`/api/documents/${shared.id}/chunks`)
      .query({ limit: 2, cursor: (first.body as Page<unknown>).nextCursor })
      .expect(200);

    expect((first.body as Page<DocumentChunk>).items.map((c) => c.text)).toEqual([
      'Chunk 0',
      'Chunk 1',
    ]);
    expect(rest.body as Page<DocumentChunk>).toEqual({
      items: [expect.objectContaining({ index: 2, text: 'Chunk 2', headingPath: ['Handbook'] })],
      nextCursor: null,
    });

    // A search result links to one passage: the list can start there.
    const from = await viewer.agent
      .get(`/api/documents/${shared.id}/chunks`)
      .query({ fromIndex: 1 })
      .expect(200);
    expect((from.body as Page<DocumentChunk>).items.map((c) => c.index)).toEqual([1, 2]);
  });
});

describe('retrying a failed document', () => {
  it('queues the failed version again, once', async () => {
    const doc = await newDocument(editor.agent);
    const version = await latestVersion(doc.id);
    await owner.db.execute(
      sql`update document_versions set status = 'failed', error = 'Nope' where id = ${version.id}`,
    );

    const res = await editor.agent.post(`/api/documents/${doc.id}/retry`).expect(200);

    expect(res.body).toMatchObject({ status: 'queued', error: null });
    const job = await queue.getJob(version.id);
    expect(job?.opts.attempts).toBe(5);
    const again = await editor.agent.post(`/api/documents/${doc.id}/retry`).expect(409);
    expect(again.body).toMatchObject({ code: 'NOT_RETRYABLE' });
  });

  it('is for editors and above', async () => {
    const doc = await newDocument(editor.agent);
    await viewer.agent.post(`/api/documents/${doc.id}/retry`).expect(403);
  });
});

describe('new versions', () => {
  const file = () => markdown(`# ${randomUUID()}\n\nBody.`);

  /** Initiates (for this document), PUTs and creates a new version of `documentId`. */
  async function uploadVersion(documentId: string, version: TestFile = file()) {
    const ticket = (await initiate(editor.agent, version, { documentId }).expect(201))
      .body as UploadTicket;
    expect((await put(ticket, version.body)).status).toBe(200);
    return createVersion(documentId, ticket.uploadId).expect(201);
  }

  function createVersion(documentId: string, uploadId: string) {
    return editor.agent
      .post(`/api/documents/${documentId}/versions`)
      .send({ uploadId, fileName: 'handbook-v2.md' });
  }

  /** Marks the latest version ready and current, as the worker would. */
  async function markReady(documentId: string) {
    const version = await latestVersion(documentId);
    await owner.db.execute(
      sql`update document_versions set status = 'ready' where id = ${version.id}`,
    );
    await owner.db.execute(
      sql`update documents set current_version_id = ${version.id} where id = ${documentId}`,
    );
    return version;
  }

  async function readyDocument(first: TestFile = file()) {
    const { ticket } = await upload(editor.agent, first);
    const doc = (await createDocument(editor.agent, ticket.uploadId).expect(201))
      .body as DocumentSummary;
    const version = await markReady(doc.id);
    return { doc, v1: version, ticket };
  }

  it('adds the next version with the same sharing and queues it; search keeps using v1', async () => {
    const { doc, v1 } = await readyDocument();

    const res = await uploadVersion(doc.id);

    expect(res.body).toMatchObject({
      id: doc.id,
      title: doc.title,
      status: 'queued',
      fileName: 'handbook-v2.md',
      version: 2,
      currentVersion: 1,
    });
    const { rows } = await owner.db.execute<{ version: number; status: string }>(
      sql`select version, status from document_versions where document_id = ${doc.id}
          order by version`,
    );
    expect(rows).toEqual([
      { version: 1, status: 'ready' },
      { version: 2, status: 'queued' },
    ]);
    const acl = await owner.db.execute<{ principal_type: string }>(
      sql`select principal_type from document_acl where document_id = ${doc.id}`,
    );
    expect(acl.rows).toEqual([{ principal_type: 'workspace' }]);
    const v2 = await latestVersion(doc.id);
    const job = await queue.getJob(v2.id);
    expect(job?.data).toEqual({
      tenantId,
      actorUserId: editor.userId,
      documentId: doc.id,
      versionId: v2.id,
    });
    expect(job?.opts.attempts).toBe(5);
    const detail = (await editor.agent.get(`/api/documents/${doc.id}`).expect(200))
      .body as DocumentDetail;
    expect(detail.currentVersionId).toBe(v1.id);
  });

  it('refuses a new version while the latest is still being indexed', async () => {
    const doc = await newDocument(editor.agent);
    const res = await initiate(editor.agent, file(), { documentId: doc.id }).expect(409);
    expect(res.body).toMatchObject({ code: 'VERSION_IN_PROGRESS' });
  });

  it('numbers concurrent uploads safely: one wins, the other waits its turn', async () => {
    const { doc } = await readyDocument();
    const tickets = await Promise.all(
      [file(), file()].map(async (version) => {
        const ticket = (await initiate(editor.agent, version, { documentId: doc.id }).expect(201))
          .body as UploadTicket;
        expect((await put(ticket, version.body)).status).toBe(200);
        return ticket;
      }),
    );

    const results = await Promise.all(tickets.map((t) => createVersion(doc.id, t.uploadId)));

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)?.body).toMatchObject({
      code: 'VERSION_IN_PROGRESS',
    });
  });

  it('refuses the same file as the latest version, before and after uploading', async () => {
    const same = file();
    // Two uploads of the file before any document has it, so one is left for a new version.
    const spare = (await upload(editor.agent, same)).ticket;
    const { doc } = await readyDocument(same);

    const early = await initiate(editor.agent, same, { documentId: doc.id }).expect(409);
    expect(early.body).toMatchObject({
      code: 'VERSION_UNCHANGED',
      message: 'This file is the same as version 1.',
    });
    const late = await createVersion(doc.id, spare.uploadId).expect(409);
    expect(late.body).toMatchObject({ code: 'VERSION_UNCHANGED' });
  });

  it("allows going back to an older version's file", async () => {
    const original = file();
    const { doc } = await readyDocument(original);
    await uploadVersion(doc.id);
    await markReady(doc.id);

    const res = await uploadVersion(doc.id, original);
    expect(res.body).toMatchObject({ version: 3, currentVersion: 2 });
  });

  it('replaces a failed latest version, even with the same file', async () => {
    const { doc } = await readyDocument();
    const broken = file();
    await uploadVersion(doc.id, broken);
    await owner.db.execute(sql`
      update document_versions set status = 'failed', error = 'Bad file'
      where id = ${(await latestVersion(doc.id)).id}`);

    const res = await uploadVersion(doc.id, broken);
    expect(res.body).toMatchObject({ version: 3, currentVersion: 1, status: 'queued' });
  });

  it('refuses a file that is already another document', async () => {
    const other = file();
    await readyDocument(other);
    const { doc } = await readyDocument();

    const res = await initiate(editor.agent, other, { documentId: doc.id }).expect(409);
    expect(res.body).toMatchObject({ code: 'DUPLICATE_DOCUMENT' });
  });

  it('turns an upload into one version only', async () => {
    const { doc, ticket } = await readyDocument();
    const res = await createVersion(doc.id, ticket.uploadId).expect(409);
    expect(res.body).toMatchObject({ code: 'UPLOAD_ALREADY_USED' });
  });

  it('is for editors and above', async () => {
    const { doc } = await readyDocument();
    await initiate(viewer.agent, file(), { documentId: doc.id }).expect(403);
    await viewer.agent
      .post(`/api/documents/${doc.id}/versions`)
      .send({ uploadId: randomUUID(), fileName: 'a.md' })
      .expect(403);
  });

  it("refuses a document the caller can't read, or another workspace's", async () => {
    const secret = (
      (
        await ownerAgent
          .post('/api/groups')
          .send({ name: `Secret ${randomUUID()}` })
          .expect(201)
      ).body as { id: string }
    ).id;
    await ownerAgent.put(`/api/groups/${secret}/members/${insider.userId}`).expect(200);
    const hidden = await newDocument(insider.agent, {
      sharing: { type: 'restricted', groupIds: [secret] },
    });
    const theirs = randomUUID();
    await owner.db.execute(sql`
      insert into documents (id, tenant_id, collection_id, title)
      values (${theirs}, ${otherTenantId}, ${otherCollectionId}, 'Theirs')`);

    for (const documentId of [hidden.id, theirs]) {
      const early = await initiate(editor.agent, file(), { documentId }).expect(404);
      expect(early.body).toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
      const { ticket } = await upload(editor.agent);
      const late = await createVersion(documentId, ticket.uploadId).expect(404);
      expect(late.body).toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
    }
  });

  it("shows any version's chunks, the current one by default", async () => {
    const { doc, v1 } = await readyDocument();
    await owner.db.execute(sql`
      insert into chunks (tenant_id, document_id, version_id, chunk_index, text, text_hash,
                          token_count, char_start, char_end, embedding, embedding_model,
                          allowed_principals)
      values (${tenantId}, ${doc.id}, ${v1.id}, 0, 'Old text', repeat('a', 64), 2, 0, 8,
              array_fill(0.1::real, array[1536])::vector, 'test', array['workspace'])`);
    await uploadVersion(doc.id);
    await markReady(doc.id);

    const current = await viewer.agent.get(`/api/documents/${doc.id}/chunks`).expect(200);
    expect((current.body as Page<DocumentChunk>).items).toEqual([]);
    const old = await viewer.agent
      .get(`/api/documents/${doc.id}/chunks`)
      .query({ versionId: v1.id })
      .expect(200);
    expect((old.body as Page<DocumentChunk>).items.map((c) => c.text)).toEqual(['Old text']);

    // A version of another document is not found, even one the caller can read.
    const other = await readyDocument();
    const res = await viewer.agent
      .get(`/api/documents/${doc.id}/chunks`)
      .query({ versionId: other.v1.id })
      .expect(404);
    expect(res.body).toMatchObject({ code: 'VERSION_NOT_FOUND' });
  });
});

describe('changing who can see a document', () => {
  const share = (agent: Agent, documentId: string, sharing: object) =>
    agent.put(`/api/documents/${documentId}/sharing`).send(sharing);

  /** A workspace-shared document, indexed (as the worker would) with one passage on `word`. */
  async function indexedDocument(word: string) {
    const doc = await newDocument(editor.agent);
    const version = await latestVersion(doc.id);
    await owner.db.execute(sql`
      insert into chunks (tenant_id, document_id, version_id, chunk_index, text, text_hash,
                          token_count, char_start, char_end, embedding, embedding_model,
                          allowed_principals)
      values (${tenantId}, ${doc.id}, ${version.id}, 0, ${`The ${word} pay bands.`},
              repeat('a', 64), 4, 0, 20, array_fill(0.1::real, array[1536])::vector, 'test',
              array['workspace'])`);
    await owner.db.execute(
      sql`update document_versions set status = 'ready' where id = ${version.id}`,
    );
    await owner.db.execute(
      sql`update documents set current_version_id = ${version.id} where id = ${doc.id}`,
    );
    return doc;
  }

  async function finds(agent: Agent, word: string, documentId: string): Promise<boolean> {
    const res = await agent
      .post('/api/search')
      .send({ query: `${word} pay bands` })
      .expect(200);
    return (res.body as { results: { documentId: string }[] }).results.some(
      (result) => result.documentId === documentId,
    );
  }

  async function aclJobs(documentId: string) {
    const jobs = await aclQueue.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed']);
    return jobs.filter((job) => (job.data as { documentId: string }).documentId === documentId);
  }

  async function aclOf(documentId: string) {
    const { rows } = await owner.db.execute<{ principal: string }>(sql`
      select principal_type || coalesce(':' || coalesce(group_id, user_id)::text, '') as principal
      from document_acl where document_id = ${documentId} order by 1`);
    return rows.map((row) => row.principal);
  }

  /** What the worker's ACL job does (the worker's own tests cover the real one). */
  async function applyAcl(documentId: string) {
    await owner.db.execute(sql`
      update chunks set allowed_principals = array(
        select principal_type || coalesce(':' || coalesce(group_id, user_id)::text, '')
        from document_acl where document_id = ${documentId})
      where document_id = ${documentId}`);
    await owner.db.execute(sql`
      update documents set acl_pending = false, acl_pending_since = null
      where id = ${documentId}`);
  }

  it('restricts a document: readers change at once, search waits for the ACL copy', async () => {
    const word = `wombat${randomUUID().slice(0, 8)}`;
    const doc = await indexedDocument(word);
    expect(await finds(viewer.agent, word, doc.id)).toBe(true);

    const res = await share(editor.agent, doc.id, {
      type: 'restricted',
      userIds: [editor.userId],
    }).expect(200);
    expect(res.body).toMatchObject({
      id: doc.id,
      aclPending: true,
      sharing: {
        type: 'restricted',
        groups: [],
        users: [{ id: editor.userId, name: expect.any(String) as string }],
      },
    });
    expect(await aclOf(doc.id)).toEqual([`user:${editor.userId}`]);
    const jobs = await aclJobs(doc.id);
    expect(jobs.map((job) => [job.name, job.data as unknown])).toEqual([
      ['reindex-acl', { tenantId, actorUserId: editor.userId, documentId: doc.id }],
    ]);

    // The viewer can no longer open it, list it or read its passages.
    await viewer.agent.get(`/api/documents/${doc.id}`).expect(404);
    await viewer.agent.get(`/api/documents/${doc.id}/chunks`).expect(404);
    const listed = await viewer.agent.get('/api/documents').query({ limit: 100 }).expect(200);
    expect((listed.body as Page<DocumentSummary>).items.map((d) => d.id)).not.toContain(doc.id);

    // Until the chunks carry the new sharing, nobody's search finds it (fail closed).
    expect(await finds(viewer.agent, word, doc.id)).toBe(false);
    expect(await finds(editor.agent, word, doc.id)).toBe(false);

    await applyAcl(doc.id);
    expect(await finds(editor.agent, word, doc.id)).toBe(true);
    expect(await finds(viewer.agent, word, doc.id)).toBe(false);
    const detail = await editor.agent.get(`/api/documents/${doc.id}`).expect(200);
    expect((detail.body as DocumentDetail).aclPending).toBe(false);
  });

  it('shares a restricted document with the workspace again', async () => {
    const doc = await newDocument(editor.agent, {
      sharing: { type: 'restricted', userIds: [editor.userId] },
    });
    await viewer.agent.get(`/api/documents/${doc.id}`).expect(404);

    await share(editor.agent, doc.id, { type: 'workspace' }).expect(200);
    expect(await aclOf(doc.id)).toEqual(['workspace']);
    await viewer.agent.get(`/api/documents/${doc.id}`).expect(200);
  });

  it('changes nothing and queues nothing when the sharing is the same', async () => {
    const doc = await newDocument(editor.agent, {
      sharing: { type: 'restricted', groupIds: [groupId], userIds: [editor.userId] },
    });
    const res = await share(editor.agent, doc.id, {
      type: 'restricted',
      // Same entries, another order and a duplicate.
      userIds: [editor.userId, editor.userId],
      groupIds: [groupId],
    }).expect(200);
    expect((res.body as DocumentDetail).aclPending).toBe(false);
    expect(await aclJobs(doc.id)).toEqual([]);
  });

  it('is for editors and above', async () => {
    const doc = await newDocument(editor.agent);
    await share(viewer.agent, doc.id, { type: 'restricted', userIds: [viewer.userId] }).expect(403);
    expect(await aclOf(doc.id)).toEqual(['workspace']);
  });

  it("is a 404 for a document the caller can't read, or another workspace's", async () => {
    const secret = (
      (
        await ownerAgent
          .post('/api/groups')
          .send({ name: `Secret ${randomUUID()}` })
          .expect(201)
      ).body as { id: string }
    ).id;
    await ownerAgent.put(`/api/groups/${secret}/members/${insider.userId}`).expect(200);
    const hidden = await newDocument(insider.agent, {
      sharing: { type: 'restricted', groupIds: [secret] },
    });
    const theirs = randomUUID();
    await owner.db.execute(sql`
      insert into documents (id, tenant_id, collection_id, title)
      values (${theirs}, ${otherTenantId}, ${otherCollectionId}, 'Theirs')`);

    for (const documentId of [hidden.id, theirs]) {
      // Even sharing with the whole workspace, which would include the caller.
      const res = await share(editor.agent, documentId, { type: 'workspace' }).expect(404);
      expect(res.body).toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
    }
    expect(await aclOf(hidden.id)).toEqual([`group:${secret}`]);
  });

  it.each([
    [
      "another workspace's group",
      () => ({ type: 'restricted', groupIds: [otherGroupId], userIds: [editor.userId] }),
      'INVALID_GROUP',
    ],
    [
      'someone outside the workspace',
      () => ({ type: 'restricted', userIds: [editor.userId, randomUUID()] }),
      'INVALID_USER',
    ],
    [
      'a sharing that leaves out the caller',
      () => ({ type: 'restricted', groupIds: [groupId], userIds: [viewer.userId] }),
      'SHARING_EXCLUDES_YOU',
    ],
    ['an empty restricted sharing', () => ({ type: 'restricted' }), 'VALIDATION_FAILED'],
  ])('refuses %s and changes nothing', async (_, sharing, code) => {
    const doc = await newDocument(editor.agent);
    const res = await share(editor.agent, doc.id, sharing()).expect(400);
    expect(res.body).toMatchObject({ code });
    expect(await aclOf(doc.id)).toEqual(['workspace']);
    expect(await aclJobs(doc.id)).toEqual([]);
    const { rows } = await owner.db.execute<{ acl_pending: boolean }>(
      sql`select acl_pending from documents where id = ${doc.id}`,
    );
    expect(rows[0]?.acl_pending).toBe(false);
  });
});

describe('deleting a document', () => {
  it('removes its rows and its file', async () => {
    const doc = await newDocument(editor.agent);
    const version = await latestVersion(doc.id);

    await editor.agent.delete(`/api/documents/${doc.id}`).expect(200);

    const { rows } = await owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from document_versions where document_id = ${doc.id}`,
    );
    expect(rows[0]?.n).toBe(0);
    await expect(
      s3.send(new HeadObjectCommand({ Bucket: testEnv.S3_BUCKET, Key: version.s3_key })),
    ).rejects.toMatchObject({ name: 'NotFound' });
    expect(await queue.getJob(version.id)).toBeUndefined();
    await editor.agent.get(`/api/documents/${doc.id}`).expect(404);
  });

  it('is for editors and above', async () => {
    const doc = await newDocument(editor.agent);
    await viewer.agent.delete(`/api/documents/${doc.id}`).expect(403);
  });
});

describe('managing collections', () => {
  it('renames a collection, refusing a name already used', async () => {
    const created = (
      await editor.agent
        .post('/api/collections')
        .send({ name: `Old ${randomUUID()}` })
        .expect(201)
    ).body as Collection;

    const renamed = await editor.agent
      .patch(`/api/collections/${created.id}`)
      .send({ name: `New ${created.id}` })
      .expect(200);
    expect(renamed.body).toMatchObject({ name: `New ${created.id}` });

    const taken = await editor.agent
      .patch(`/api/collections/${created.id}`)
      .send({ name: collection.name })
      .expect(409);
    expect(taken.body).toMatchObject({ code: 'COLLECTION_NAME_TAKEN' });
    await viewer.agent.patch(`/api/collections/${created.id}`).send({ name: 'x' }).expect(403);
  });

  it('deletes only an empty collection', async () => {
    const empty = (
      await editor.agent
        .post('/api/collections')
        .send({ name: `Empty ${randomUUID()}` })
        .expect(201)
    ).body as Collection;
    await editor.agent.delete(`/api/collections/${empty.id}`).expect(200);

    const used = await editor.agent.delete(`/api/collections/${collection.id}`).expect(409);
    expect(used.body).toMatchObject({ code: 'COLLECTION_NOT_EMPTY' });
  });
});
