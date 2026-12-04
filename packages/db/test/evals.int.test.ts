import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asApp, ownerPool, PG, PG_CHECK_VIOLATION } from './helpers.js';

// Fixed ids, unique to this file (other suites share evidence_test).
const id = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const tenantA = id('e7a1');
const tenantB = id('e7a2');
const setA = id('e7a3');
const setB = id('e7a4');
const caseA = id('e7a5');
const runA = id('e7a6');

const evidence = `'[{"document":"Handbook","quote":"Parental leave lasts sixteen weeks."}]'::jsonb`;

beforeAll(async () => {
  await ownerPool.query('delete from tenants where id = any($1)', [[tenantA, tenantB]]);
  await ownerPool.query(`
    insert into tenants (id, name, slug) values
      ('${tenantA}', 'Evals A', 'evals-a-db'), ('${tenantB}', 'Evals B', 'evals-b-db');
    insert into eval_sets (id, tenant_id, name) values
      ('${setA}', '${tenantA}', 'Handbook'), ('${setB}', '${tenantB}', 'Handbook');
    insert into eval_cases (id, tenant_id, eval_set_id, position, type, question, evidence) values
      ('${caseA}', '${tenantA}', '${setA}', 0, 'factual', 'How long is leave?', ${evidence});
    insert into eval_runs (id, tenant_id, eval_set_id) values ('${runA}', '${tenantA}', '${setA}');
    insert into eval_results (tenant_id, run_id, case_id) values ('${tenantA}', '${runA}', '${caseA}');
  `);
});

afterAll(async () => {
  await ownerPool.query('delete from tenants where id = any($1)', [[tenantA, tenantB]]);
});

const inTenantA = (query: string, values?: unknown[]) =>
  asApp({ tenantId: tenantA }, (client) => client.query(query, values));

describe('eval tables', () => {
  it("show only the current workspace's rows", async () => {
    for (const table of ['eval_sets', 'eval_cases', 'eval_runs', 'eval_results']) {
      const { rows } = await inTenantA(`select tenant_id from ${table}`);
      expect(rows.map((r: { tenant_id: string }) => r.tenant_id)).toEqual([tenantA]);
    }
    const none = await asApp({}, (client) => client.query('select * from eval_sets'));
    expect(none.rows).toEqual([]);
  });

  it("refuse a case in another workspace's set", async () => {
    await expect(
      inTenantA(
        `insert into eval_cases (tenant_id, eval_set_id, position, type, question, evidence)
         values ($1, $2, 1, 'factual', 'Sneaky?', ${evidence})`,
        [tenantA, setB],
      ),
    ).rejects.toMatchObject({ code: PG.foreignKeyViolation });
  });

  it('refuse evidence on an unanswerable case, and none on any other', async () => {
    const insert = (type: string, ev: string) =>
      inTenantA(
        `insert into eval_cases (tenant_id, eval_set_id, position, type, question, evidence)
         values ($1, $2, 9, '${type}', 'Q?', ${ev})`,
        [tenantA, setA],
      );
    await expect(insert('unanswerable', evidence)).rejects.toMatchObject({
      code: PG_CHECK_VIOLATION,
    });
    await expect(insert('factual', `'[]'::jsonb`)).rejects.toMatchObject({
      code: PG_CHECK_VIOLATION,
    });
    await expect(insert('unanswerable', `'[]'::jsonb`)).resolves.toBeDefined();
  });

  it('delete cases, runs and results with their set', async () => {
    // In a transaction that rolls back, so the fixtures stay for the other tests.
    const client = await ownerPool.connect();
    try {
      await client.query('begin');
      await client.query('delete from eval_sets where id = $1', [setA]);
      for (const table of ['eval_cases', 'eval_runs', 'eval_results']) {
        const { rows } = await client.query(`select 1 from ${table} where tenant_id = $1`, [
          tenantA,
        ]);
        expect(rows, table).toEqual([]);
      }
    } finally {
      await client.query('rollback');
      client.release();
    }
  });
});
