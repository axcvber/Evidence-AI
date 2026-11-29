import { randomUUID } from 'node:crypto';
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createDb } from '@evidence/db';
import { INGEST_DOCUMENT_JOB, INGESTION_QUEUE } from '@evidence/shared';
import { Queue, QueueEvents, UnrecoverableError } from 'bullmq';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processIngestJob } from '../src/ingestion/ingestion.processor.js';
import { createIngestionWorker } from '../src/ingestion/ingestion.worker.js';
import { ObjectReader } from '../src/storage/object-reader.js';
import { pdfWith, scannedPdf } from './support/fixtures.js';
import { testEnv } from './support/env.js';

// Fixed ids, unique to this file (other suites share evidence_test).
const id = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const tenantA = id('1a9e5a');
const tenantB = id('1a9e5b');
const collectionA = id('1a9e5c');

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
const deps = { db: app.db, reader };

const MD = { fileName: 'handbook.md', mimeType: 'text/markdown' };
const PDF = { fileName: 'scan.pdf', mimeType: 'application/pdf' };

interface Version {
  documentId: string;
  versionId: string;
  s3Key: string;
}

/** A queued document version in tenant A, optionally with its file in MinIO. */
async function queuedVersion(
  file: { fileName: string; mimeType: string },
  body: Uint8Array | null,
): Promise<Version> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const s3Key = `tenants/${tenantA}/uploads/test/${versionId}`;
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
  await owner.db.execute(sql`
    insert into documents (id, tenant_id, collection_id, title)
      values (${documentId}, ${tenantA}, ${collectionA}, ${file.fileName})
  `);
  await owner.db.execute(sql`
    insert into document_versions
        (id, tenant_id, document_id, version, s3_key, file_name, mime_type, size_bytes, content_hash)
      values (${versionId}, ${tenantA}, ${documentId}, 1, ${s3Key}, ${file.fileName},
              ${file.mimeType}, ${body?.length ?? 0}, ${'0'.repeat(64)})
  `);
  return { documentId, versionId, s3Key };
}

async function versionState(versionId: string) {
  const { rows } = await owner.db.execute<{ status: string; error: string | null }>(
    sql`select status, error from document_versions where id = ${versionId}`,
  );
  return rows[0];
}

const payload = (v: Version, tenantId = tenantA) => ({
  tenantId,
  documentId: v.documentId,
  versionId: v.versionId,
});

beforeAll(async () => {
  await owner.db.execute(sql`delete from tenants where id in (${tenantA}, ${tenantB})`);
  await owner.db.execute(sql`
    insert into tenants (id, name, slug) values
      (${tenantA}, 'Ingest A', 'ingest-a'), (${tenantB}, 'Ingest B', 'ingest-b')
  `);
  await owner.db.execute(
    sql`insert into collections (id, tenant_id, name) values (${collectionA}, ${tenantA}, 'C')`,
  );
});

afterAll(async () => {
  const listed = await s3.send(
    new ListObjectsV2Command({ Bucket: testEnv.S3_BUCKET, Prefix: `tenants/${tenantA}/` }),
  );
  const keys = (listed.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
  if (keys.length > 0) {
    await s3.send(
      new DeleteObjectsCommand({ Bucket: testEnv.S3_BUCKET, Delete: { Objects: keys } }),
    );
  }
  await owner.db.execute(sql`delete from tenants where id in (${tenantA}, ${tenantB})`);
  s3.destroy();
  reader.destroy();
  await Promise.all([app.pool.end(), owner.pool.end()]);
});

describe('processIngestJob', () => {
  it('marks the version parsing and parses the file', async () => {
    const version = await queuedVersion(MD, new TextEncoder().encode('# Handbook\n\nWelcome.\n'));

    const outcome = await processIngestJob(deps, payload(version));

    expect(outcome).toEqual({
      status: 'chunked',
      characters: 21,
      pages: null,
      headings: 1,
      chunks: 1,
    });
    expect(await versionState(version.versionId)).toEqual({ status: 'parsing', error: null });
  });

  it('fails a scanned PDF with a message for the user, and does not retry it', async () => {
    const version = await queuedVersion(PDF, await scannedPdf());

    await expect(processIngestJob(deps, payload(version))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    const state = await versionState(version.versionId);
    expect(state?.status).toBe('failed');
    expect(state?.error).toMatch(/looks scanned/);
  });

  it('leaves the version for a retry when the file cannot be read from storage', async () => {
    const version = await queuedVersion(MD, null);

    const error: unknown = await processIngestJob(deps, payload(version)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(UnrecoverableError);
    expect((await versionState(version.versionId))?.status).toBe('parsing');
  });

  it("cannot touch another tenant's version (RLS hides it)", async () => {
    const version = await queuedVersion(MD, new TextEncoder().encode('# Mine'));

    const outcome = await processIngestJob(deps, payload(version, tenantB));

    expect(outcome).toEqual({ status: 'skipped', reason: 'version not found' });
    expect((await versionState(version.versionId))?.status).toBe('queued');
  });

  it('skips a version that already failed or finished', async () => {
    const version = await queuedVersion(MD, new TextEncoder().encode('# Done'));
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
  it('processes a job added to the queue the way the API adds it', async () => {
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

      expect(result).toMatchObject({ status: 'chunked', pages: 1, headings: 1, chunks: 1 });
      expect((await versionState(version.versionId))?.status).toBe('parsing');
    } finally {
      await worker.close();
      await queue.obliterate({ force: true });
      await queue.close();
      await events.close();
      await Promise.all([producer.quit(), consumer.quit()]);
    }
  });
});
