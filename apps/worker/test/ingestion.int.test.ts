import { randomUUID } from 'node:crypto';
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createFakeEmbedder, Embedder } from '@evidence/ai';
import { chunks, createDb, searchableChunks, withTenantContext } from '@evidence/db';
import {
  groupPrincipal,
  INGEST_DOCUMENT_JOB,
  INGEST_JOB_OPTIONS,
  INGESTION_DEAD_LETTER_QUEUE,
  INGESTION_QUEUE,
} from '@evidence/shared';
import { Queue, QueueEvents, UnrecoverableError } from 'bullmq';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EXHAUSTED_MESSAGE,
  IngestionDeps,
  IngestProgress,
  processIngestJob,
} from '../src/ingestion/ingestion.processor.js';
import { createIngestionWorker, DeadLetter } from '../src/ingestion/ingestion.worker.js';
import { sweepStaleVersions } from '../src/maintenance/sweep-stale-versions.js';
import { ObjectReader } from '../src/storage/object-reader.js';
import { pdfWith, scannedPdf } from './support/fixtures.js';
import { testEnv } from './support/env.js';

// Fixed ids, unique to this file (other suites share evidence_test).
const id = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const tenantA = id('1a9e5a');
const tenantB = id('1a9e5b');
const brokeTenant = id('1a9e5d'); // ingested with a $0 workspace limit
const collectionA = id('1a9e5c');
const brokeCollection = id('1a9e5e');
const hrGroup = id('1a9e5f');

const app = createDb(testEnv.TEST_DATABASE_URL, { max: 2 });
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });
const s3Options = {
  endpoint: testEnv.S3_ENDPOINT,
  region: testEnv.S3_REGION,
  bucket: testEnv.S3_BUCKET,
  accessKeyId: testEnv.S3_ACCESS_KEY_ID,
  secretAccessKey: testEnv.S3_SECRET_ACCESS_KEY,
  forcePathStyle: true,
};
const s3 = new S3Client({
  endpoint: s3Options.endpoint,
  region: s3Options.region,
  forcePathStyle: true,
  credentials: { accessKeyId: s3Options.accessKeyId, secretAccessKey: s3Options.secretAccessKey },
});
const reader = new ObjectReader(s3Options);
const embedder = createFakeEmbedder();
// A workspace limit far above what the tests spend; the cost-limit test uses its own.
const deps: IngestionDeps = {
  db: app.db,
  reader,
  embedder,
  limits: { workspaceMonthlyUsd: 50, memberMonthlyUsd: null },
};

const MD = { fileName: 'handbook.md', mimeType: 'text/markdown' };
const PDF = { fileName: 'scan.pdf', mimeType: 'application/pdf' };
const markdown = (text: string) => new TextEncoder().encode(text);

interface Version {
  tenantId: string;
  documentId: string;
  versionId: string;
}

type Sharing = 'workspace' | 'hr' | 'nobody';

/** A queued document version with its sharing, optionally with its file in MinIO. */
async function queuedVersion(
  file: { fileName: string; mimeType: string },
  body: Uint8Array | null,
  { tenantId = tenantA, sharing = 'workspace' }: { tenantId?: string; sharing?: Sharing } = {},
): Promise<Version> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const s3Key = `tenants/${tenantId}/uploads/test/${versionId}`;
  if (body) {
    await s3.send(
      new PutObjectCommand({
        Bucket: testEnv.S3_BUCKET,
        Key: s3Key,
        Body: body,
        ContentType: file.mimeType,
      }),
    );
  }
  const collection = tenantId === brokeTenant ? brokeCollection : collectionA;
  await owner.db.execute(sql`
    insert into documents (id, tenant_id, collection_id, title)
      values (${documentId}, ${tenantId}, ${collection}, ${file.fileName})
  `);
  await owner.db.execute(sql`
    insert into document_versions
        (id, tenant_id, document_id, version, s3_key, file_name, mime_type, size_bytes, content_hash)
      values (${versionId}, ${tenantId}, ${documentId}, 1, ${s3Key}, ${file.fileName},
              ${file.mimeType}, ${body?.length ?? 0}, ${'0'.repeat(64)})
  `);
  if (sharing === 'workspace') {
    await owner.db.execute(sql`
      insert into document_acl (tenant_id, document_id, principal_type)
        values (${tenantId}, ${documentId}, 'workspace')`);
  } else if (sharing === 'hr') {
    await owner.db.execute(sql`
      insert into document_acl (tenant_id, document_id, principal_type, group_id)
        values (${tenantId}, ${documentId}, 'group', ${hrGroup})`);
  }
  return { tenantId, documentId, versionId };
}

async function versionState(versionId: string) {
  const { rows } = await owner.db.execute<{
    status: string;
    error: string | null;
    indexed: boolean;
    current: boolean;
  }>(sql`
    select v.status, v.error, v.indexed_at is not null as indexed,
           d.current_version_id is not distinct from v.id as current
    from document_versions v join documents d on d.id = v.document_id
    where v.id = ${versionId}
  `);
  return rows[0];
}

async function storedChunks(versionId: string) {
  const { rows } = await owner.db.execute<{
    chunk_index: number;
    text: string;
    dims: number;
    allowed_principals: string[];
    has_tsv: boolean;
    embedding_model: string;
  }>(sql`
    select chunk_index, text, vector_dims(embedding) as dims, allowed_principals,
           tsv @@ plainto_tsquery('english', 'leave') as has_tsv, embedding_model
    from chunks where version_id = ${versionId} order by chunk_index
  `);
  return rows;
}

async function usageFor(versionId: string) {
  const { rows } = await owner.db.execute<{ n: number; tokens: number }>(sql`
    select count(*)::int as n, coalesce(sum(input_tokens), 0)::int as tokens
    from usage_events where metadata->>'versionId' = ${versionId}
  `);
  return rows[0];
}

const payload = (v: Version, tenantId = v.tenantId) => ({
  tenantId,
  documentId: v.documentId,
  versionId: v.versionId,
});

const HANDBOOK = '# Handbook\n\nEveryone gets 25 days of leave per year.\n';

beforeAll(async () => {
  const tenants = [tenantA, tenantB, brokeTenant];
  await owner.db.execute(sql`delete from tenants where id in ${tenants}`);
  await owner.db.execute(sql`
    insert into tenants (id, name, slug) values
      (${tenantA}, 'Ingest A', 'ingest-a'),
      (${tenantB}, 'Ingest B', 'ingest-b'),
      (${brokeTenant}, 'Ingest broke', 'ingest-broke')
  `);
  await owner.db.execute(sql`
    insert into collections (id, tenant_id, name) values
      (${collectionA}, ${tenantA}, 'C'), (${brokeCollection}, ${brokeTenant}, 'C')
  `);
  await owner.db.execute(
    sql`insert into groups (id, tenant_id, name) values (${hrGroup}, ${tenantA}, 'HR')`,
  );
});

afterAll(async () => {
  for (const tenant of [tenantA, brokeTenant]) {
    const listed = await s3.send(
      new ListObjectsV2Command({ Bucket: testEnv.S3_BUCKET, Prefix: `tenants/${tenant}/` }),
    );
    const keys = (listed.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
    if (keys.length > 0) {
      await s3.send(
        new DeleteObjectsCommand({ Bucket: testEnv.S3_BUCKET, Delete: { Objects: keys } }),
      );
    }
  }
  await owner.db.execute(sql`delete from tenants where id in ${[tenantA, tenantB, brokeTenant]}`);
  s3.destroy();
  reader.destroy();
  await Promise.all([app.pool.end(), owner.pool.end()]);
});

describe('indexing a document', () => {
  it('embeds and writes the chunks, marks the version ready and current, and meters the cost', async () => {
    const version = await queuedVersion(MD, markdown(HANDBOOK));

    const outcome = await processIngestJob(deps, payload(version));

    expect(outcome).toEqual({
      status: 'ready',
      characters: HANDBOOK.length,
      pages: null,
      headings: 1,
      chunks: 1,
      embedded: 1,
      reused: 0,
    });
    expect(await versionState(version.versionId)).toEqual({
      status: 'ready',
      error: null,
      indexed: true,
      current: true,
    });
    expect(await storedChunks(version.versionId)).toEqual([
      {
        chunk_index: 0,
        text: HANDBOOK.trim(),
        dims: 1536,
        allowed_principals: ['workspace'],
        has_tsv: true,
        embedding_model: 'fake-embedding',
      },
    ]);
    const usage = await usageFor(version.versionId);
    expect(usage?.n).toBe(1);
    expect(usage?.tokens).toBeGreaterThan(0);
  });

  it("embeds each chunk with its document's title and heading path, but stores only the passage", async () => {
    const version = await queuedVersion(MD, markdown('# Leave\n\n## Carry over\n\nFive days.\n'));
    embedder.calls.length = 0;

    await processIngestJob(deps, payload(version));

    expect(embedder.calls).toEqual([
      ['handbook.md > Leave\n\n# Leave\n\n## Carry over\n\nFive days.'],
    ]);
    expect((await storedChunks(version.versionId))[0]?.text).toBe(
      '# Leave\n\n## Carry over\n\nFive days.',
    );
  });

  it("copies a group-only document's sharing onto its chunks, so only the group finds it", async () => {
    const restricted = await queuedVersion(MD, markdown('# Salary bands\n\nConfidential.'), {
      sharing: 'hr',
    });
    await processIngestJob(deps, payload(restricted));

    expect((await storedChunks(restricted.versionId))[0]?.allowed_principals).toEqual([
      groupPrincipal(hrGroup),
    ]);
    const found = (principals: string[]) =>
      withTenantContext(app.db, { tenantId: tenantA }, async (tx) => {
        const rows = await tx
          .select({ versionId: chunks.versionId })
          .from(chunks)
          .where(searchableChunks(principals));
        return rows.some((row) => row.versionId === restricted.versionId);
      });
    expect(await found(['workspace', groupPrincipal(hrGroup)])).toBe(true);
    expect(await found(['workspace'])).toBe(false);
  });

  it('waits for a sharing change being saved, so its chunks get the new sharing', async () => {
    const version = await queuedVersion(MD, markdown(HANDBOOK));
    // A sharing change in progress (as DocumentsService.updateSharing makes it), on its own
    // connection: its transaction holds the document row until released.
    const changer = createDb(testEnv.TEST_DATABASE_URL, { max: 1 });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const change = withTenantContext(changer.db, { tenantId: tenantA }, async (tx) => {
      await tx.execute(sql`select id from documents where id = ${version.documentId} for update`);
      await tx.execute(sql`delete from document_acl where document_id = ${version.documentId}`);
      await tx.execute(sql`
        insert into document_acl (tenant_id, document_id, principal_type, group_id)
        values (${tenantA}, ${version.documentId}, 'group', ${hrGroup})`);
      await tx.execute(sql`
        update documents set acl_pending = true, acl_pending_since = now()
        where id = ${version.documentId}`);
      locked();
      await held;
    });
    try {
      await isLocked;
      const ingest = processIngestJob(deps, payload(version));
      // Until ingestion is blocked on the document row, about to read the sharing.
      for (let i = 0; i < 200; i++) {
        const { rows } = await owner.db.execute<{ n: number }>(
          sql`select count(*)::int as n from pg_locks where not granted`,
        );
        if ((rows[0]?.n ?? 0) > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      release();
      await change;
      await ingest;
    } finally {
      release();
      await changer.pool.end();
    }

    // Read after the change committed: never the old workspace-wide sharing.
    expect((await storedChunks(version.versionId))[0]?.allowed_principals).toEqual([
      groupPrincipal(hrGroup),
    ]);
  });

  it('indexes a version again without duplicating its chunks', async () => {
    const version = await queuedVersion(MD, markdown(HANDBOOK));
    await processIngestJob(deps, payload(version));
    await owner.db.execute(
      sql`update document_versions set status = 'embedding' where id = ${version.versionId}`,
    );

    await processIngestJob(deps, payload(version));

    expect(await storedChunks(version.versionId)).toHaveLength(1);
    expect((await versionState(version.versionId))?.status).toBe('ready');
  });
});

describe('when indexing cannot finish', () => {
  it('fails a scanned PDF with a message for the user, and does not retry it', async () => {
    const version = await queuedVersion(PDF, await scannedPdf());

    await expect(processIngestJob(deps, payload(version))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    const state = await versionState(version.versionId);
    expect(state?.status).toBe('failed');
    expect(state?.error).toMatch(/looks scanned/);
  });

  it('stops at the monthly cost limit: nothing is embedded, spent or written', async () => {
    const version = await queuedVersion(MD, markdown(HANDBOOK), { tenantId: brokeTenant });
    embedder.calls.length = 0;

    const broke = { ...deps, limits: { workspaceMonthlyUsd: 0, memberMonthlyUsd: null } };
    await expect(processIngestJob(broke, payload(version))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );

    const state = await versionState(version.versionId);
    expect(state?.status).toBe('failed');
    expect(state?.error).toMatch(/this month's AI budget/);
    expect(embedder.calls).toEqual([]);
    expect(await storedChunks(version.versionId)).toEqual([]);
    expect((await usageFor(version.versionId))?.n).toBe(0);
  });

  it('fails clearly when no embedding provider is configured', async () => {
    const version = await queuedVersion(MD, markdown(HANDBOOK));

    await expect(
      processIngestJob({ ...deps, embedder: null }, payload(version)),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect((await versionState(version.versionId))?.error).toMatch(/isn't configured/);
  });

  it('fails a document shared with nobody instead of making it unreachable', async () => {
    const version = await queuedVersion(MD, markdown(HANDBOOK), { sharing: 'nobody' });

    await expect(processIngestJob(deps, payload(version))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    expect((await versionState(version.versionId))?.error).toMatch(/isn't shared/);
    expect(await storedChunks(version.versionId)).toEqual([]);
  });

  it('leaves the version for a retry when the provider is down', async () => {
    const version = await queuedVersion(MD, markdown(HANDBOOK));
    const down: Embedder = {
      ...embedder,
      embed: () => Promise.reject(new Error('provider unavailable')),
    };

    const error: unknown = await processIngestJob(
      { ...deps, embedder: down },
      payload(version),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(UnrecoverableError);
    expect((await versionState(version.versionId))?.status).toBe('embedding');
    expect((await usageFor(version.versionId))?.n).toBe(0);
  });

  it('leaves the version for a retry when the file cannot be read from storage', async () => {
    const version = await queuedVersion(MD, null);

    const error: unknown = await processIngestJob(deps, payload(version)).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(UnrecoverableError);
    expect((await versionState(version.versionId))?.status).toBe('parsing');
  });
});

describe('which jobs are processed', () => {
  it("cannot touch another tenant's version (RLS hides it)", async () => {
    const version = await queuedVersion(MD, markdown('# Mine'));

    const outcome = await processIngestJob(deps, payload(version, tenantB));

    expect(outcome).toEqual({ status: 'skipped', reason: 'version not found' });
    expect((await versionState(version.versionId))?.status).toBe('queued');
  });

  it('skips a version that already failed or finished', async () => {
    const version = await queuedVersion(MD, markdown('# Done'));
    await owner.db.execute(
      sql`update document_versions set status = 'failed' where id = ${version.versionId}`,
    );
    expect(await processIngestJob(deps, payload(version))).toEqual({
      status: 'skipped',
      reason: 'version is failed',
    });
  });

  it('refuses an invalid payload before touching the database', async () => {
    await expect(processIngestJob(deps, { documentId: 'x' })).rejects.toThrow();
  });
});

interface Harness {
  queue: Queue;
  deadLetter: Queue<DeadLetter>;
  events: QueueEvents;
}

/** A real BullMQ setup with its own prefix: the queue, the worker under test and the DLQ. */
async function withWorker(
  workerDeps: IngestionDeps,
  run: (harness: Harness) => Promise<void>,
): Promise<void> {
  const prefix = `evidence:test:${randomUUID()}:queue`;
  const redis = () => new Redis(testEnv.TEST_REDIS_URL, { maxRetriesPerRequest: null });
  const connections = [redis(), redis(), redis(), redis()] as const;
  const [producer, consumer, eventsConnection, deadLetterConnection] = connections;
  const events = new QueueEvents(INGESTION_QUEUE, { connection: eventsConnection, prefix });
  const queue = new Queue(INGESTION_QUEUE, { connection: producer, prefix });
  const deadLetter = new Queue<DeadLetter>(INGESTION_DEAD_LETTER_QUEUE, {
    connection: deadLetterConnection,
    prefix,
  });
  const worker = createIngestionWorker(workerDeps, {
    connection: consumer,
    prefix,
    concurrency: 1,
    deadLetter,
  });
  try {
    await events.waitUntilReady();
    await run({ queue, deadLetter, events });
  } finally {
    await worker.close();
    for (const q of [queue, deadLetter]) {
      await q.obliterate({ force: true });
      await q.close();
    }
    await events.close();
    await Promise.all(connections.map((c) => c.quit()));
  }
}

/** The dead-letter entry of a version, if any (entry ids are `<versionId>_<time>`; BullMQ ids may not contain a colon). */
async function deadLetterFor(deadLetter: Queue<DeadLetter>, versionId: string) {
  const jobs = await deadLetter.getJobs(['waiting']);
  return jobs.find((job) => job.id?.startsWith(`${versionId}_`))?.data;
}

const fastRetries = (attempts: number) => ({ attempts, backoff: { type: 'fixed', delay: 50 } });

async function eventually<T>(read: () => Promise<T | undefined>, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error('Timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe('the ingestion worker (BullMQ)', () => {
  it('indexes a job added to the queue the way the API adds it', async () => {
    await withWorker(deps, async ({ queue, events }) => {
      const bytes = await pdfWith([
        [{ text: 'Leave policy', size: 20 }, { text: 'Everyone gets 25 days of leave per year.' }],
      ]);
      const version = await queuedVersion(
        { fileName: 'policy.pdf', mimeType: 'application/pdf' },
        bytes,
      );
      const job = await queue.add(INGEST_DOCUMENT_JOB, payload(version), {
        ...INGEST_JOB_OPTIONS,
        jobId: version.versionId,
      });

      const result: unknown = await job.waitUntilFinished(events, 30_000);

      expect(result).toMatchObject({ status: 'ready', pages: 1, headings: 1, chunks: 1 });
      expect((await versionState(version.versionId))?.status).toBe('ready');
    });
  });

  it('retries a provider failure and succeeds on a later attempt', async () => {
    let calls = 0;
    const flaky: Embedder = {
      ...embedder,
      embed: (texts) => {
        calls++;
        return calls === 1 ? Promise.reject(new Error('rate limited')) : embedder.embed(texts);
      },
    };
    await withWorker({ ...deps, embedder: flaky }, async ({ queue, events }) => {
      const version = await queuedVersion(MD, markdown(HANDBOOK));
      const job = await queue.add(INGEST_DOCUMENT_JOB, payload(version), {
        ...fastRetries(3),
        jobId: version.versionId,
      });

      await job.waitUntilFinished(events, 30_000);

      expect(calls).toBe(2);
      expect((await versionState(version.versionId))?.status).toBe('ready');
    });
  });

  it('dead-letters a job that fails every attempt and marks its version failed', async () => {
    const down: Embedder = {
      ...embedder,
      embed: () => Promise.reject(new Error('provider unavailable')),
    };
    await withWorker({ ...deps, embedder: down }, async ({ queue, deadLetter, events }) => {
      const version = await queuedVersion(MD, markdown(HANDBOOK));
      const job = await queue.add(INGEST_DOCUMENT_JOB, payload(version), {
        ...fastRetries(2),
        jobId: version.versionId,
      });

      await expect(job.waitUntilFinished(events, 30_000)).rejects.toThrow('provider unavailable');

      const letter = await eventually(
        async () => await deadLetterFor(deadLetter, version.versionId),
      );
      expect(letter).toMatchObject({
        queue: INGESTION_QUEUE,
        payload: payload(version),
        error: 'provider unavailable',
        attempts: 2,
      });
      const state = await eventually(async () => {
        const current = await versionState(version.versionId);
        return current?.status === 'failed' ? current : undefined;
      });
      expect(state.error).toBe(EXHAUSTED_MESSAGE);
    });
  });

  it('dead-letters an unreadable file after one attempt, keeping its own message', async () => {
    await withWorker(deps, async ({ queue, deadLetter, events }) => {
      const version = await queuedVersion(PDF, await scannedPdf());
      const job = await queue.add(INGEST_DOCUMENT_JOB, payload(version), {
        ...fastRetries(5),
        jobId: version.versionId,
      });

      await expect(job.waitUntilFinished(events, 30_000)).rejects.toThrow(/SCANNED_PDF/);

      const letter = await eventually(
        async () => await deadLetterFor(deadLetter, version.versionId),
      );
      expect(letter).toMatchObject({ attempts: 1 });
      expect((await versionState(version.versionId))?.error).toMatch(/looks scanned/);
    });
  });
});

describe('progress', () => {
  it('reports each stage in order', async () => {
    const version = await queuedVersion(MD, markdown(HANDBOOK));
    const reported: IngestProgress[] = [];

    await processIngestJob({ ...deps, onProgress: (p) => void reported.push(p) }, payload(version));

    expect(reported).toEqual([
      { stage: 'parsing', percent: 5 },
      { stage: 'chunking', percent: 15 },
      { stage: 'embedding', percent: 20 },
      { stage: 'embedding', percent: 90 },
      { stage: 'writing', percent: 95 },
    ]);
  });
});

describe('a new version of a document', () => {
  const sections = (changed: string) =>
    [
      `# Leave\n\n${'Everyone gets 25 days of leave per year. '.repeat(40)}`,
      `# Expenses\n\n${'Keep every receipt for travel and meals. '.repeat(40)}`,
      `# Security\n\n${changed}`,
    ].join('\n\n');

  /** Version `number` of the same document, with its file in MinIO. */
  async function nextVersion(first: Version, number: number, body: Uint8Array): Promise<Version> {
    const versionId = randomUUID();
    const s3Key = `tenants/${tenantA}/uploads/test/${versionId}`;
    await s3.send(new PutObjectCommand({ Bucket: testEnv.S3_BUCKET, Key: s3Key, Body: body }));
    await owner.db.execute(sql`
      insert into document_versions
          (id, tenant_id, document_id, version, s3_key, file_name, mime_type, size_bytes, content_hash)
        values (${versionId}, ${tenantA}, ${first.documentId}, ${number}, ${s3Key}, 'handbook.md',
                'text/markdown', 1, ${String(number).repeat(64)})
    `);
    return { ...first, versionId };
  }

  /** The versions whose chunks search would return for this document. */
  const searchedVersions = (documentId: string) =>
    withTenantContext(app.db, { tenantId: tenantA }, async (tx) => {
      const rows = await tx
        .selectDistinct({ versionId: chunks.versionId })
        .from(chunks)
        .where(sql`${chunks.documentId} = ${documentId} and ${searchableChunks(['workspace'])}`);
      return rows.map((row) => row.versionId);
    });

  const chunkCount = async (versionId: string) => (await storedChunks(versionId)).length;

  it('embeds only the chunks that changed and reuses the rest', async () => {
    const v1 = await queuedVersion(MD, markdown(sections('Lock your screen.')));
    const first = await processIngestJob(deps, payload(v1));
    expect(first).toMatchObject({ chunks: 3, embedded: 3, reused: 0 });

    // Version 2 of the same document, with only the last section changed.
    const v2 = await nextVersion(v1, 2, markdown(sections('Lock your screen and badge out.')));
    embedder.calls.length = 0;

    const second = await processIngestJob(deps, payload(v2));

    expect(second).toMatchObject({ status: 'ready', chunks: 3, embedded: 1, reused: 2 });
    expect(embedder.calls).toEqual([
      ['handbook.md > Security\n\n# Security\n\nLock your screen and badge out.'],
    ]);
    expect((await usageFor(v2.versionId))?.n).toBe(1);
    const { rows } = await owner.db.execute<{ same: boolean }>(sql`
      select a.embedding = b.embedding as same
      from chunks a join chunks b on a.text_hash = b.text_hash
      where a.version_id = ${v1.versionId} and b.version_id = ${v2.versionId} and a.chunk_index = 0
    `);
    expect(rows).toEqual([{ same: true }]);
    expect((await versionState(v2.versionId))?.current).toBe(true);
  });

  it("keeps the old version's chunks, but search only uses the current version", async () => {
    const v1 = await queuedVersion(MD, markdown(sections('Lock your screen.')));
    await processIngestJob(deps, payload(v1));
    expect(await searchedVersions(v1.documentId)).toEqual([v1.versionId]);

    const v2 = await nextVersion(v1, 2, markdown(sections('Badge out.')));
    // While v2 is being indexed, search keeps using v1.
    expect(await searchedVersions(v1.documentId)).toEqual([v1.versionId]);
    await processIngestJob(deps, payload(v2));

    expect(await searchedVersions(v1.documentId)).toEqual([v2.versionId]);
    expect(await chunkCount(v1.versionId)).toBe(3);
    expect((await versionState(v1.versionId))?.status).toBe('ready');
  });

  it('keeps searching the previous version when the new one fails', async () => {
    const v1 = await queuedVersion(MD, markdown(sections('Lock your screen.')));
    await processIngestJob(deps, payload(v1));
    const v2 = await nextVersion(v1, 2, await scannedPdf());
    await owner.db.execute(sql`
      update document_versions set file_name = 'scan.pdf', mime_type = 'application/pdf'
      where id = ${v2.versionId}`);

    await expect(processIngestJob(deps, payload(v2))).rejects.toBeInstanceOf(UnrecoverableError);

    expect((await versionState(v2.versionId))?.status).toBe('failed');
    expect((await versionState(v1.versionId))?.current).toBe(true);
    expect(await searchedVersions(v1.documentId)).toEqual([v1.versionId]);
  });
});

describe('the stale-version sweep', () => {
  it('re-queues a version stuck in queued once, and leaves a queued job alone', async () => {
    const prefix = `evidence:test:${randomUUID()}:queue`;
    const connection = new Redis(testEnv.TEST_REDIS_URL);
    const queue = new Queue(INGESTION_QUEUE, { connection, prefix });
    try {
      const version = await queuedVersion(MD, markdown(HANDBOOK));
      await owner.db.execute(sql`
        update document_versions set created_at = now() - interval '1 hour'
        where id = ${version.versionId}`);

      // Other tests' stuck versions may be swept too; only this one is checked.
      await sweepStaleVersions(app.db, queue, { olderThanMinutes: 10, maxVersions: 1000 });
      const job = await queue.getJob(version.versionId);
      expect(job?.data).toEqual(payload(version));
      expect(job?.opts.attempts).toBe(INGEST_JOB_OPTIONS.attempts);

      await sweepStaleVersions(app.db, queue, { olderThanMinutes: 10, maxVersions: 1000 });
      expect(await queue.getJobCountByTypes('waiting', 'delayed')).toBeGreaterThanOrEqual(1);
      const again = (await queue.getJobs(['waiting', 'delayed'])).filter(
        (j) => j.id === version.versionId,
      );
      expect(again).toHaveLength(1);
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
      await connection.quit();
    }
  });
});
