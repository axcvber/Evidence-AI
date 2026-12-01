import { groupPrincipal, PRINCIPAL_WORKSPACE, userPrincipal } from '@evidence/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadTestEnv } from '../env.js';
import { createDb } from '../src/client.js';
import { hybridSearch, RetrievalCandidate } from '../src/retrieval.js';
import { withTenantContext } from '../src/tenant-context.js';
import { ownerPool } from './helpers.js';

// Fixed ids, unique to this file (other suites share evidence_test).
const id = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const tenantA = id('5ea0a');
const tenantB = id('5ea0b');
const collectionA = id('5ea0c');
const collectionB = id('5ea0d');
const hrGroup = id('5ea0e');
const hrUser = id('5ea1');
const engUser = id('5ea2');

const hr = [PRINCIPAL_WORKSPACE, groupPrincipal(hrGroup), userPrincipal(hrUser)];
const eng = [PRINCIPAL_WORKSPACE, userPrincipal(engUser)];

const { db, pool } = createDb(loadTestEnv().TEST_DATABASE_URL, { max: 2 });

/** A 1536-dimension vector literal with the given non-zero coordinates (1-based). */
function vector(entries: Record<number, number>): string {
  const values = new Array<number>(1536).fill(0);
  for (const [dimension, value] of Object.entries(entries)) values[Number(dimension) - 1] = value;
  return `[${values.join(',')}]`;
}
const QUERY_VECTOR = vector({ 1: 1 });
const QUERY = 'How long is parental leave?';

interface ChunkFixture {
  tenantId?: string;
  title: string;
  text: string;
  vector: string;
  principals?: string[];
  status?: string;
  current?: boolean;
  aclPending?: boolean;
}

let next = 0;
/** One document with one version and one chunk; returns the document id. */
async function addDocument(f: ChunkFixture): Promise<string> {
  next++;
  const tenantId = f.tenantId ?? tenantA;
  const documentId = id(`5eb${String(next).padStart(3, '0')}`);
  const versionId = id(`5ec${String(next).padStart(3, '0')}`);
  const run = (text: string, params: unknown[]) => ownerPool.query(text, params);
  await run(
    `insert into documents (id, tenant_id, collection_id, title, acl_pending)
     values ($1, $2, $3, $4, $5)`,
    [
      documentId,
      tenantId,
      tenantId === tenantA ? collectionA : collectionB,
      f.title,
      f.aclPending ?? false,
    ],
  );
  await run(
    `insert into document_versions
       (id, tenant_id, document_id, version, s3_key, file_name, mime_type, size_bytes,
        content_hash, status)
     values ($1, $2, $3, 1, $5, 'doc.md', 'text/markdown', 10, repeat('a', 64), $4)`,
    [versionId, tenantId, documentId, f.status ?? 'ready', `test/${versionId}`],
  );
  await run(
    `insert into chunks (tenant_id, document_id, version_id, chunk_index, text, text_hash,
                         token_count, char_start, char_end, embedding, embedding_model,
                         allowed_principals)
     values ($1, $2, $3, 0, $4, repeat('b', 64), 5, 0, length($4), $5::vector, 'test', $6)`,
    [tenantId, documentId, versionId, f.text, f.vector, f.principals ?? [PRINCIPAL_WORKSPACE]],
  );
  if (f.current ?? true) {
    await run('update documents set current_version_id = $1 where id = $2', [
      versionId,
      documentId,
    ]);
  }
  return documentId;
}

function search(
  principals: string[],
  { text = QUERY, embedding = QUERY_VECTOR, limit = 50, tenantId = tenantA } = {},
): Promise<RetrievalCandidate[]> {
  return withTenantContext(db, { tenantId }, (tx) =>
    hybridSearch(tx, {
      principals,
      text,
      embedding: JSON.parse(embedding) as number[],
      limit,
    }),
  );
}

const titles = (results: RetrievalCandidate[]) => results.map((r) => r.documentTitle);

beforeAll(async () => {
  await ownerPool.query('delete from tenants where id = any($1)', [[tenantA, tenantB]]);
  await ownerPool.query(
    `insert into tenants (id, name, slug) values ($1, 'Search A', 'search-a'), ($2, 'Search B', 'search-b')`,
    [tenantA, tenantB],
  );
  await ownerPool.query(
    `insert into collections (id, tenant_id, name) values ($1, $2, 'Policies'), ($3, $4, 'Policies')`,
    [collectionA, tenantA, collectionB, tenantB],
  );
  await ownerPool.query(`insert into groups (id, tenant_id, name) values ($1, $2, 'HR')`, [
    hrGroup,
    tenantA,
  ]);

  // Visible to everyone in A.
  await addDocument({
    title: 'Both lists',
    text: 'Parental leave lasts sixteen weeks for every new parent.',
    vector: vector({ 1: 1 }),
  });
  await addDocument({
    title: 'Vector only',
    text: 'Caring for a newborn: time away from work is paid in full.',
    vector: vector({ 1: 0.9, 2: 0.1 }),
  });
  await addDocument({
    title: 'Keyword only',
    text: 'Requests for parental leave go to the People team.',
    vector: vector({ 3: 1 }),
  });
  await addDocument({
    title: 'Unrelated',
    text: 'Expenses are reimbursed monthly.',
    vector: vector({ 4: 1 }),
  });

  // Never returned to anyone outside HR, though it's the closest vector and a keyword match.
  await addDocument({
    title: 'HR only',
    text: 'Parental leave pay bands and salary details.',
    vector: vector({ 1: 1 }),
    principals: [groupPrincipal(hrGroup)],
  });
  // Never returned to anyone: an old version, a pending sharing change, a version not ready.
  await addDocument({
    title: 'Old version',
    text: 'Parental leave lasts twelve weeks.',
    vector: vector({ 1: 1 }),
    current: false,
  });
  await addDocument({
    title: 'Sharing pending',
    text: 'Parental leave policy draft.',
    vector: vector({ 1: 1 }),
    aclPending: true,
  });
  await addDocument({
    title: 'Not ready',
    text: 'Parental leave, being re-indexed.',
    vector: vector({ 1: 1 }),
    status: 'embedding',
  });
  // Another tenant's identical passage.
  await addDocument({
    tenantId: tenantB,
    title: 'Other tenant',
    text: 'Parental leave lasts sixteen weeks for every new parent.',
    vector: vector({ 1: 1 }),
  });
});

afterAll(async () => {
  await ownerPool.query('delete from tenants where id = any($1)', [[tenantA, tenantB]]);
  await Promise.all([pool.end(), ownerPool.end()]);
});

describe('hybrid retrieval', () => {
  it('ranks a chunk found by both lists first, and reports each rank', async () => {
    const results = await search(eng);

    expect(results[0]).toMatchObject({ documentTitle: 'Both lists', semanticRank: 1 });
    expect(results[0]?.keywordRank).not.toBeNull();
    expect(results.find((r) => r.documentTitle === 'Vector only')).toMatchObject({
      keywordRank: null,
    });
    expect(results.find((r) => r.documentTitle === 'Keyword only')?.keywordRank).not.toBeNull();
    const scores = results.map((r) => r.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it('matches any of the question’s terms, not all of them', async () => {
    // "sabbatical" appears nowhere; "parental" and "leave" still match.
    const results = await search(eng, {
      text: 'sabbatical or parental leave rules',
      embedding: vector({ 5: 1 }),
    });
    expect(titles(results.filter((r) => r.keywordRank !== null)).sort()).toEqual([
      'Both lists',
      'Keyword only',
    ]);
  });

  it('respects the limit', async () => {
    expect(await search(eng, { limit: 2 })).toHaveLength(2);
  });
});

describe('what retrieval never returns', () => {
  it('a group-only chunk to someone outside the group', async () => {
    expect(titles(await search(eng))).not.toContain('HR only');
    expect(titles(await search(hr))).toContain('HR only');
  });

  it('anything, without principals', async () => {
    expect(await search([])).toEqual([]);
  });

  it('old versions, pending sharing changes or versions that are not ready', async () => {
    const found = titles(await search(hr));
    expect(found).not.toContain('Old version');
    expect(found).not.toContain('Sharing pending');
    expect(found).not.toContain('Not ready');
  });

  it("another workspace's chunks", async () => {
    expect(titles(await search(hr))).not.toContain('Other tenant');
    expect(titles(await search(eng, { tenantId: tenantB }))).toEqual(['Other tenant']);
  });
});

describe('filtered recall', () => {
  it('filters before the limit: visible chunks behind 300 closer hidden ones are found', async () => {
    // 300 HR-only chunks, all closer to the query than "Vector only".
    const documentId = await addDocument({
      title: 'HR bulk',
      text: 'Bulk passage 0',
      vector: vector({ 1: 1, 10: 0.01 }),
      principals: [groupPrincipal(hrGroup)],
    });
    await ownerPool.query(
      `insert into chunks (tenant_id, document_id, version_id, chunk_index, text, text_hash,
                           token_count, char_start, char_end, embedding, embedding_model,
                           allowed_principals)
       select c.tenant_id, c.document_id, c.version_id, i, 'Bulk passage ' || i, c.text_hash,
              3, 0, 10,
              -- The query direction plus small random noise (norm about 0.05), so all 300
              -- are closer to the query than "Vector only", as dense real embeddings would be.
              (select ('[' || string_agg(((case when d = 1 then 1 else 0 end)
                                          + (random() - 0.5) * 0.0045 + 0 * i)::text,
                                         ',' order by d) || ']')
                 from generate_series(1, 1536) d)::vector,
              'test', c.allowed_principals
       from chunks c, generate_series(1, 300) i
       where c.document_id = $1`,
      [documentId],
    );

    const results = await search(eng, { text: 'newborn' });
    const rankOf = (title: string) => results.find((r) => r.documentTitle === title)?.semanticRank;
    expect(rankOf('Both lists')).toBe(1);
    expect(rankOf('Vector only')).toBe(2);
  });

  it('turns on iterative index scans for its own transaction only', async () => {
    const inside = await withTenantContext(db, { tenantId: tenantA }, async (tx) => {
      await hybridSearch(tx, {
        principals: eng,
        text: QUERY,
        embedding: JSON.parse(QUERY_VECTOR) as number[],
        limit: 5,
      });
      return (
        await tx.execute<{ scan: string; ef: string }>(
          sql`select current_setting('hnsw.iterative_scan') as scan,
                     current_setting('hnsw.ef_search') as ef`,
        )
      ).rows[0];
    });
    expect(inside).toEqual({ scan: 'relaxed_order', ef: '100' });

    const after = await withTenantContext(db, { tenantId: tenantA }, async (tx) => {
      await tx.execute(sql`select '[1]'::vector`); // loads pgvector, so its settings exist
      return (
        await tx.execute<{ scan: string }>(
          sql`select current_setting('hnsw.iterative_scan') as scan`,
        )
      ).rows[0];
    });
    expect(after?.scan).toBe('off');
  });
});
