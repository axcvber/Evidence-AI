import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadTestEnv } from '../env.js';
import { createDb } from '../src/client.js';
import { staleQueuedVersions } from '../src/maintenance.js';
import { appPool, asApp, authPool, documentFixtureSql, ownerPool, PG } from './helpers.js';

const id = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const tenantA = id('5ee9a');
const tenantB = id('5ee9b');
const staleInB = id('5ee9c'); // queued an hour ago, in another tenant
const freshInB = id('5ee9d'); // queued just now
const readyInB = id('5ee9e'); // old but ready

const app = createDb(loadTestEnv().TEST_DATABASE_URL, { max: 1 });

beforeAll(async () => {
  await ownerPool.query('delete from tenants where id = any($1)', [[tenantA, tenantB]]);
  await ownerPool.query(`
    insert into tenants (id, name, slug) values
      ('${tenantA}', 'Sweep A', 'sweep-a'), ('${tenantB}', 'Sweep B', 'sweep-b');
    insert into collections (id, tenant_id, name) values ('${id('5ee9f')}', '${tenantB}', 'C');
    ${documentFixtureSql({ tenantId: tenantB, collectionId: id('5ee9f'), documentId: id('5eea0'), versionId: staleInB, principals: ['workspace'], current: false })}
    ${documentFixtureSql({ tenantId: tenantB, collectionId: id('5ee9f'), documentId: id('5eea1'), versionId: freshInB, principals: ['workspace'], current: false })}
    ${documentFixtureSql({ tenantId: tenantB, collectionId: id('5ee9f'), documentId: id('5eea2'), versionId: readyInB, principals: ['workspace'] })}
    update document_versions set status = 'queued', created_at = now() - interval '1 hour'
      where id = '${staleInB}';
    update document_versions set status = 'queued' where id = '${freshInB}';
    update document_versions set created_at = now() - interval '1 hour' where id = '${readyInB}';
  `);
});

afterAll(async () => {
  await ownerPool.query('delete from tenants where id = any($1)', [[tenantA, tenantB]]);
  await Promise.all([app.pool.end(), ownerPool.end(), appPool.end(), authPool.end()]);
});

describe('stale_queued_versions (the sweep)', () => {
  it('finds versions queued too long in any tenant, returning only their IDs', async () => {
    const found = await staleQueuedVersions(app.db, 10, 1000);
    const ours = found.filter((v) => v.tenantId === tenantB);
    expect(ours).toEqual([{ tenantId: tenantB, documentId: id('5eea0'), versionId: staleInB }]);
  });

  it('is the only way across tenants: the same rows stay hidden from a direct query', async () => {
    const { rows } = await asApp({ tenantId: tenantA }, (client) =>
      client.query('select id from document_versions where id = $1', [staleInB]),
    );
    expect(rows).toEqual([]);
  });

  it('caps the number of rows', async () => {
    expect(await staleQueuedVersions(app.db, 10, 0)).toEqual([]);
  });

  it('cannot be called by the auth role', async () => {
    await expect(
      authPool.query("select * from stale_queued_versions(interval '1 minute', 10)"),
    ).rejects.toMatchObject({ code: PG.insufficientPrivilege });
  });

  it('is not executable by PUBLIC', async () => {
    const { rows } = await ownerPool.query<{ allowed: boolean }>(
      `select has_function_privilege('public', 'stale_queued_versions(interval, integer)', 'execute') as allowed`,
    );
    expect(rows[0]?.allowed).toBe(false);
  });
});
