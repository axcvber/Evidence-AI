import { groupPrincipal, PRINCIPAL_WORKSPACE, userPrincipal } from '@evidence/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadTestEnv } from '../env.js';
import { loadUserPrincipals, readableDocuments, searchableChunks } from '../src/access.js';
import { createDb } from '../src/client.js';
import { chunks, documents } from '../src/schema/index.js';
import { withTenantContext } from '../src/tenant-context.js';
import {
  asApp,
  documentFixtureSql,
  fakeEmbedding,
  ownerPool,
  PG,
  PG_CHECK_VIOLATION,
  PG_UNIQUE_VIOLATION,
  sha256Of,
} from './helpers.js';

// Fixed ids, unique to this file (other suites share evidence_test).
const id = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const tenantA = id('d0c0a');
const tenantB = id('d0c0b');
const hrUser = id('d0c1');
const engUser = id('d0c2');
const outsider = id('d0c3'); // member of B only
const hrGroup = id('d0c4');
const groupInB = id('d0c5');
const collectionA = id('d0c6');
const collectionB = id('d0c7');
const salaryDoc = id('d0c8'); // HR only
const handbookDoc = id('d0c9'); // whole workspace
const salaryV1 = id('d0ca');
const salaryV2 = id('d0cb');
const handbookV1 = id('d0cc');
const docInB = id('d0cd');
const versionInB = id('d0ce');

const { db, pool } = createDb(loadTestEnv().TEST_DATABASE_URL, { max: 2 });

beforeAll(async () => {
  await ownerPool.query('delete from tenants where id = any($1)', [[tenantA, tenantB]]);
  await ownerPool.query('delete from users where id = any($1)', [[hrUser, engUser, outsider]]);
  await ownerPool.query(`
    insert into tenants (id, name, slug) values
      ('${tenantA}', 'Docs A', 'docs-a'), ('${tenantB}', 'Docs B', 'docs-b');
    insert into users (id, name, email) values
      ('${hrUser}', 'Hana', 'hana@docs.test'),
      ('${engUser}', 'Eli', 'eli@docs.test'),
      ('${outsider}', 'Olga', 'olga@docs.test');
    insert into memberships (tenant_id, user_id, role) values
      ('${tenantA}', '${hrUser}', 'owner'),
      ('${tenantA}', '${engUser}', 'viewer'),
      ('${tenantB}', '${outsider}', 'owner');
    insert into groups (id, tenant_id, name) values
      ('${hrGroup}', '${tenantA}', 'HR'), ('${groupInB}', '${tenantB}', 'HR');
    insert into group_members (tenant_id, group_id, user_id) values
      ('${tenantA}', '${hrGroup}', '${hrUser}');
    insert into collections (id, tenant_id, name) values
      ('${collectionA}', '${tenantA}', 'Policies'), ('${collectionB}', '${tenantB}', 'Policies');
  `);
  // Salary bands: v1 was current, v2 is now current; both versions keep their chunks.
  await ownerPool.query(`
    ${documentFixtureSql({ tenantId: tenantA, collectionId: collectionA, documentId: salaryDoc, versionId: salaryV1, principals: [groupPrincipal(hrGroup)], current: false })}
    ${documentFixtureSql({ tenantId: tenantA, collectionId: collectionA, documentId: salaryDoc, versionId: salaryV2, version: 2, principals: [groupPrincipal(hrGroup)] })}
    ${documentFixtureSql({ tenantId: tenantA, collectionId: collectionA, documentId: handbookDoc, versionId: handbookV1, principals: [PRINCIPAL_WORKSPACE] })}
    ${documentFixtureSql({ tenantId: tenantB, collectionId: collectionB, documentId: docInB, versionId: versionInB, principals: [PRINCIPAL_WORKSPACE] })}
    insert into document_acl (tenant_id, document_id, principal_type, group_id) values
      ('${tenantA}', '${salaryDoc}', 'group', '${hrGroup}');
    insert into document_acl (tenant_id, document_id, principal_type) values
      ('${tenantA}', '${handbookDoc}', 'workspace'),
      ('${tenantB}', '${docInB}', 'workspace');
  `);
});

afterAll(async () => {
  await ownerPool.query('delete from tenants where id = any($1)', [[tenantA, tenantB]]);
  await ownerPool.query('delete from users where id = any($1)', [[hrUser, engUser, outsider]]);
  await Promise.all([pool.end(), ownerPool.end()]);
});

/** Runs one statement as evidence_app inside tenant A and rolls it back. */
const inTenantA = (statement: string, params: unknown[] = []) =>
  asApp({ tenantId: tenantA }, (client) => client.query(statement, params));

const chunkInsert = (overrides: Partial<Record<string, string>> = {}) => {
  const values = {
    tenant_id: `'${tenantA}'`,
    document_id: `'${handbookDoc}'`,
    version_id: `'${handbookV1}'`,
    chunk_index: '1',
    text: `'Another passage'`,
    text_hash: `'${sha256Of(99)}'`,
    token_count: '2',
    char_start: '30',
    char_end: '45',
    embedding: fakeEmbedding,
    embedding_model: `'test'`,
    allowed_principals: `array['workspace']`,
    ...overrides,
  };
  return `insert into chunks (${Object.keys(values).join(', ')}) values (${Object.values(values).join(', ')})`;
};

describe('cross-tenant references are impossible', () => {
  it("rejects a document in another tenant's collection", async () => {
    await expect(
      inTenantA('insert into documents (tenant_id, collection_id, title) values ($1, $2, $3)', [
        tenantA,
        collectionB,
        'Sneaky',
      ]),
    ).rejects.toMatchObject({ code: PG.foreignKeyViolation });
  });

  it("rejects a chunk pointing at another tenant's version", async () => {
    await expect(
      inTenantA(chunkInsert({ document_id: `'${docInB}'`, version_id: `'${versionInB}'` })),
    ).rejects.toMatchObject({ code: PG.foreignKeyViolation });
  });

  it("rejects a chunk whose document isn't its version's document", async () => {
    await expect(inTenantA(chunkInsert({ version_id: `'${salaryV2}'` }))).rejects.toMatchObject({
      code: PG.foreignKeyViolation,
    });
  });

  it("rejects sharing with another tenant's group", async () => {
    await expect(
      inTenantA(
        `insert into document_acl (tenant_id, document_id, principal_type, group_id)
         values ($1, $2, 'group', $3)`,
        [tenantA, handbookDoc, groupInB],
      ),
    ).rejects.toMatchObject({ code: PG.foreignKeyViolation });
  });

  it('rejects sharing with a user who is not a member of the workspace', async () => {
    await expect(
      inTenantA(
        `insert into document_acl (tenant_id, document_id, principal_type, user_id)
         values ($1, $2, 'user', $3)`,
        [tenantA, handbookDoc, outsider],
      ),
    ).rejects.toMatchObject({ code: PG.foreignKeyViolation });
  });
});

describe('constraints', () => {
  it.each([
    ['workspace with a group', `'workspace', '${hrGroup}', null`],
    ['group without a group id', `'group', null, null`],
    ['user with a group id', `'user', '${hrGroup}', '${hrUser}'`],
  ])('rejects an ACL row that does not match its type: %s', async (_, values) => {
    await expect(
      inTenantA(
        `insert into document_acl (tenant_id, document_id, principal_type, group_id, user_id)
         values ('${tenantA}', '${handbookDoc}', ${values})`,
      ),
    ).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
  });

  it('rejects the same ACL entry twice, including the workspace entry', async () => {
    await expect(
      inTenantA(
        `insert into document_acl (tenant_id, document_id, principal_type) values ($1, $2, 'workspace')`,
        [tenantA, handbookDoc],
      ),
    ).rejects.toMatchObject({ code: PG_UNIQUE_VIOLATION });
  });

  it('rejects a chunk with no allowed principals (it would be silently unreachable)', async () => {
    await expect(
      inTenantA(chunkInsert({ allowed_principals: `'{}'::text[]` })),
    ).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
  });

  it.each([
    ['an empty character range', { char_start: '10', char_end: '10' }],
    ['a malformed text hash', { text_hash: `'not-a-hash'` }],
    ['a page range that ends before it starts', { page_start: '3', page_end: '2' }],
  ])('rejects a chunk with %s', async (_, overrides) => {
    await expect(inTenantA(chunkInsert(overrides))).rejects.toMatchObject({
      code: PG_CHECK_VIOLATION,
    });
  });

  it('rejects a second chunk at the same position of a version (idempotent ingestion)', async () => {
    await expect(inTenantA(chunkInsert({ chunk_index: '0' }))).rejects.toMatchObject({
      code: PG_UNIQUE_VIOLATION,
    });
  });

  it('rejects a version with a malformed content hash', async () => {
    await expect(
      inTenantA(
        `insert into document_versions
           (tenant_id, document_id, version, s3_key, file_name, mime_type, size_bytes, content_hash)
         values ($1, $2, 9, 'test/bad-hash', 'a.md', 'text/markdown', 1, 'abc')`,
        [tenantA, handbookDoc],
      ),
    ).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
  });

  it('generates the full-text vector from the chunk text', async () => {
    const { rows } = await inTenantA(
      `select tsv @@ plainto_tsquery('english', 'salary band') as matches from chunks
       where version_id = $1`,
      [handbookV1],
    );
    expect(rows).toEqual([{ matches: true }]);
  });

  it('refuses to delete a collection that still has documents', async () => {
    await expect(
      inTenantA('delete from collections where id = $1', [collectionA]),
    ).rejects.toMatchObject({ code: PG.foreignKeyViolation });
  });
});

describe('document access helpers', () => {
  const principalsOf = (userId: string) =>
    withTenantContext(db, { tenantId: tenantA, userId }, (tx) => loadUserPrincipals(tx, userId));

  const searchableDocumentsFor = (principals: string[]) =>
    withTenantContext(db, { tenantId: tenantA }, async (tx) => {
      const rows = await tx
        .select({ documentId: chunks.documentId, versionId: chunks.versionId })
        .from(chunks)
        .where(searchableChunks(principals));
      return rows;
    });

  const readableFor = (principals: string[]) =>
    withTenantContext(db, { tenantId: tenantA }, async (tx) => {
      const rows = await tx
        .select({ id: documents.id })
        .from(documents)
        .where(readableDocuments(principals));
      return rows.map((row) => row.id).sort();
    });

  it('loads the workspace, the user and their groups', async () => {
    expect(await principalsOf(hrUser)).toEqual([
      PRINCIPAL_WORKSPACE,
      userPrincipal(hrUser),
      groupPrincipal(hrGroup),
    ]);
    expect(await principalsOf(engUser)).toEqual([PRINCIPAL_WORKSPACE, userPrincipal(engUser)]);
  });

  it('gives a non-member no principals, not even the workspace', async () => {
    expect(await principalsOf(outsider)).toEqual([]);
  });

  it('lets the HR group search the HR-only document, current version only', async () => {
    const found = await searchableDocumentsFor(await principalsOf(hrUser));
    expect(found).toEqual(
      expect.arrayContaining([
        { documentId: salaryDoc, versionId: salaryV2 },
        { documentId: handbookDoc, versionId: handbookV1 },
      ]),
    );
    expect(found).toHaveLength(2); // not salaryV1, not tenant B
  });

  it('hides the HR-only document from someone outside the group', async () => {
    const found = await searchableDocumentsFor(await principalsOf(engUser));
    expect(found).toEqual([{ documentId: handbookDoc, versionId: handbookV1 }]);
  });

  it('finds nothing without principals (fail closed)', async () => {
    expect(await searchableDocumentsFor([])).toEqual([]);
    expect(await readableFor([])).toEqual([]);
  });

  it('hides a document from search while its sharing change is pending', async () => {
    const hr = await principalsOf(hrUser);
    await ownerPool.query(
      'update documents set acl_pending = true, acl_pending_since = now() where id = $1',
      [salaryDoc],
    );
    try {
      const found = await searchableDocumentsFor(hr);
      expect(found.map((row) => row.documentId)).toEqual([handbookDoc]);
    } finally {
      await ownerPool.query(
        'update documents set acl_pending = false, acl_pending_since = null where id = $1',
        [salaryDoc],
      );
    }
  });

  it('refuses a pending flag without its time, so the sweep can always find it', async () => {
    await expect(
      ownerPool.query('update documents set acl_pending = true where id = $1', [salaryDoc]),
    ).rejects.toMatchObject({ constraint: 'documents_acl_pending_since' });
  });

  it('lists only the documents shared with the caller', async () => {
    expect(await readableFor(await principalsOf(hrUser))).toEqual([salaryDoc, handbookDoc].sort());
    expect(await readableFor(await principalsOf(engUser))).toEqual([handbookDoc]);
  });

  it('matches a document shared with one user directly', async () => {
    await ownerPool.query(
      `insert into document_acl (tenant_id, document_id, principal_type, user_id)
       values ($1, $2, 'user', $3)`,
      [tenantA, salaryDoc, engUser],
    );
    try {
      expect(await readableFor(await principalsOf(engUser))).toEqual(
        [salaryDoc, handbookDoc].sort(),
      );
    } finally {
      await ownerPool.query(`delete from document_acl where document_id = $1 and user_id = $2`, [
        salaryDoc,
        engUser,
      ]);
    }
  });
});

describe('deleting a workspace', () => {
  it('removes its collections, documents, versions, ACL and chunks', async () => {
    const tenant = id('d0cf');
    const collection = id('d0d0');
    await ownerPool.query('delete from tenants where id = $1', [tenant]);
    await ownerPool.query(`
      insert into tenants (id, name, slug) values ('${tenant}', 'Gone', 'docs-gone');
      insert into collections (id, tenant_id, name) values ('${collection}', '${tenant}', 'C');
      ${documentFixtureSql({ tenantId: tenant, collectionId: collection, documentId: id('d0d1'), versionId: id('d0d2'), principals: ['workspace'] })}
      insert into document_acl (tenant_id, document_id, principal_type)
        values ('${tenant}', '${id('d0d1')}', 'workspace');
    `);

    await ownerPool.query('delete from tenants where id = $1', [tenant]);

    const { rows } = await ownerPool.query<{ n: number }>(
      `select (select count(*) from collections where tenant_id = $1)
            + (select count(*) from documents where tenant_id = $1)
            + (select count(*) from document_versions where tenant_id = $1)
            + (select count(*) from document_acl where tenant_id = $1)
            + (select count(*) from chunks where tenant_id = $1) as n`,
      [tenant],
    );
    expect(Number(rows[0]?.n)).toBe(0);
  });
});
