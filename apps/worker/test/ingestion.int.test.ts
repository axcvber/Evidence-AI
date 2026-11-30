import { randomUUID } from 'node:crypto';
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createFakeEmbedder, Embedder } from '@evidence/ai';
import { chunks, createDb, searchableChunks, withTenantContext } from '@evidence/db';
import { groupPrincipal, INGEST_DOCUMENT_JOB, INGESTION_QUEUE } from '@evidence/shared';
import { Queue, QueueEvents, UnrecoverableError } from 'bullmq';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IngestionDeps, processIngestJob } from '../src/ingestion/ingestion.processor.js';
import { createIngestionWorker } from '../src/ingestion/ingestion.worker.js';
import { ObjectReader } from '../src/storage/object-reader.js';
import { pdfWith, scannedPdf } from './support/fixtures.js';
import { testEnv } from './support/env.js';

// Fixed ids, unique to this file (other suites share evidence_test).
const id = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const tenantA = id('1a9e5a');
const tenantB = id('1a9e5b');
const brokeTenant = id('1a9e5d'); // monthly cost limit of $0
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
const deps: IngestionDeps = { db: app.db, reader, embedder };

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
    insert into tenants (id, name, slug, monthly_cost_limit_usd) values
      (${tenantA}, 'Ingest A', 'ingest-a', 50),
      (${tenantB}, 'Ingest B', 'ingest-b', 50),
      (${brokeTenant}, 'Ingest broke', 'ingest-broke', 0)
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

  it('embeds each chunk with its heading path, but stores only the passage', async () => {
    const version = await queuedVersion(MD, markdown('# Leave\n\n## Carry over\n\nFive days.\n'));
    embedder.calls.length = 0;

    await processIngestJob(deps, payload(version));

    expect(embedder.calls).toEqual([['Leave\n\n# Leave\n\n## Carry over\n\nFive days.']]);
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

    await expect(processIngestJob(deps, payload(version))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );

    const state = await versionState(version.versionId);
    expect(state?.status).toBe('failed');
    expect(state?.error).toMatch(/monthly AI cost limit/);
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

describe('the ingestion worker', () => {
  it('indexes a job added to the queue the way the API adds it', async () => {
    const prefix = `evidence:test:${randomUUID()}:queue`;
    const producer = new Redis(testEnv.TEST_REDIS_URL);
    const consumer = new Redis(testEnv.TEST_REDIS_URL, { maxRetriesPerRequest: null });
    const events = new QueueEvents(INGESTION_QUEUE, {
      connection: new Redis(testEnv.TEST_REDIS_URL, { maxRetriesPerRequest: null }),
      prefix,
    });
    const queue = new Queue(INGESTION_QUEUE, { connection: producer, prefix });
    const worker = createIngestionWorker(deps, { connection: consumer, prefix, concurrency: 1 });
    try {
      await events.waitUntilReady();
      const bytes = await pdfWith([
        [{ text: 'Leave policy', size: 20 }, { text: 'Everyone gets 25 days of leave per year.' }],
      ]);
      const version = await queuedVersion(
        { fileName: 'policy.pdf', mimeType: 'application/pdf' },
        bytes,
      );

      const job = await queue.add(INGEST_DOCUMENT_JOB, payload(version), {
        jobId: version.versionId,
      });
      const result: unknown = await job.waitUntilFinished(events, 30_000);

      expect(result).toMatchObject({ status: 'ready', pages: 1, headings: 1, chunks: 1 });
      expect((await versionState(version.versionId))?.status).toBe('ready');
    } finally {
      await worker.close();
      await queue.obliterate({ force: true });
      await queue.close();
      await events.close();
      await Promise.all([producer.quit(), consumer.quit()]);
    }
  });
});
