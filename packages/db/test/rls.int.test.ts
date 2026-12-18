import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appPool,
  asApp,
  authPool,
  documentFixtureSql,
  ownerPool,
  PG,
  PG_CHECK_VIOLATION,
} from './helpers.js';

// Fixed ids keep failures readable.
const tenantA = '00000000-0000-4000-8000-00000000000a';
const tenantB = '00000000-0000-4000-8000-00000000000b';
const alice = '00000000-0000-4000-8000-0000000a11ce'; // owner of A
const bob = '00000000-0000-4000-8000-000000000b0b'; // owner of B
const carol = '00000000-0000-4000-8000-0000000ca201'; // member of A and B
const groupA = '00000000-0000-4000-8000-0000000064a0';
const groupB = '00000000-0000-4000-8000-0000000064b0';
const collectionA = '00000000-0000-4000-8000-0000000c01a0';
const collectionB = '00000000-0000-4000-8000-0000000c01b0';
const documentA = '00000000-0000-4000-8000-0000000d0ca0';
const documentB = '00000000-0000-4000-8000-0000000d0cb0';
const versionA = '00000000-0000-4000-8000-0000000e00a0';
const versionB = '00000000-0000-4000-8000-0000000e00b0';
const aliceChat = '00000000-0000-4000-8000-0000000c4a71'; // Alice's conversation in A
const carolChat = '00000000-0000-4000-8000-0000000c4a72'; // Carol's conversation in A
const aliceAnswer = '00000000-0000-4000-8000-0000000a2501'; // An answer in Alice's conversation
const aliceUnrated = '00000000-0000-4000-8000-0000000a2502'; // One she hasn't rated

const tenantTables = [
  'memberships',
  'groups',
  'group_members',
  'audit_log',
  'invitations',
  'collections',
  'documents',
  'document_versions',
  'document_acl',
  'chunks',
  'usage_events',
  'cost_reservations',
] as const;

const documentTables = tenantTables.slice(-7, -2);

beforeAll(async () => {
  // Other packages' suites share evidence_test, so only this file's fixtures are reset.
  // Deleting tenants and users cascades to everything that references them.
  await ownerPool.query('delete from tenants where id = any($1)', [[tenantA, tenantB]]);
  await ownerPool.query('delete from users where id = any($1)', [[alice, bob, carol]]);
  await ownerPool.query(`
    insert into tenants (id, name, slug) values
      ('${tenantA}', 'Tenant A', 'tenant-a'),
      ('${tenantB}', 'Tenant B', 'tenant-b');
    insert into users (id, name, email) values
      ('${alice}', 'Alice', 'alice@a.test'),
      ('${bob}', 'Bob', 'bob@b.test'),
      ('${carol}', 'Carol', 'carol@ab.test');
    insert into memberships (tenant_id, user_id, role) values
      ('${tenantA}', '${alice}', 'owner'),
      ('${tenantA}', '${carol}', 'viewer'),
      ('${tenantB}', '${bob}', 'owner'),
      ('${tenantB}', '${carol}', 'editor');
    insert into groups (id, tenant_id, name) values
      ('${groupA}', '${tenantA}', 'HR'),
      ('${groupB}', '${tenantB}', 'HR');
    insert into group_members (tenant_id, group_id, user_id) values
      ('${tenantA}', '${groupA}', '${alice}'),
      ('${tenantB}', '${groupB}', '${bob}');
    insert into usage_events (tenant_id, operation, provider, model, cost_usd, latency_ms) values
      ('${tenantA}', 'ingest.embed', 'openai', 'text-embedding-3-small', 0.001, 10),
      ('${tenantB}', 'ingest.embed', 'openai', 'text-embedding-3-small', 0.002, 10);
    insert into cost_reservations (tenant_id, operation, amount_usd, expires_at) values
      ('${tenantA}', 'chat.generate', 0.01, now() + interval '15 minutes'),
      ('${tenantB}', 'chat.generate', 0.01, now() + interval '15 minutes');
    insert into audit_log (tenant_id, actor_user_id, action, target_type) values
      ('${tenantA}', '${alice}', 'group.created', 'group'),
      ('${tenantB}', '${bob}', 'group.created', 'group');
    insert into invitations (tenant_id, email, role, inviter_id, expires_at) values
      ('${tenantA}', 'new-a@a.test', 'viewer', '${alice}', now() + interval '7 days'),
      ('${tenantB}', 'new-b@b.test', 'editor', '${bob}', now() + interval '7 days');
    insert into collections (id, tenant_id, name) values
      ('${collectionA}', '${tenantA}', 'Policies'),
      ('${collectionB}', '${tenantB}', 'Policies');
  `);
  await ownerPool.query(`
    ${documentFixtureSql({ tenantId: tenantA, collectionId: collectionA, documentId: documentA, versionId: versionA, principals: ['workspace'] })}
    ${documentFixtureSql({ tenantId: tenantB, collectionId: collectionB, documentId: documentB, versionId: versionB, principals: ['workspace'] })}
    insert into document_acl (tenant_id, document_id, principal_type) values
      ('${tenantA}', '${documentA}', 'workspace'),
      ('${tenantB}', '${documentB}', 'workspace');
    insert into conversations (id, tenant_id, user_id, title) values
      ('${aliceChat}', '${tenantA}', '${alice}', 'Salary review'),
      ('${carolChat}', '${tenantA}', '${carol}', 'Parental leave');
    insert into messages (tenant_id, conversation_id, user_id, role, content) values
      ('${tenantA}', '${aliceChat}', '${alice}', 'user', 'Who gets a raise?'),
      ('${tenantA}', '${carolChat}', '${carol}', 'user', 'How long is parental leave?');
    insert into messages (id, tenant_id, conversation_id, user_id, role, content, status) values
      ('${aliceAnswer}', '${tenantA}', '${aliceChat}', '${alice}', 'assistant', 'Everyone [1].', 'answered'),
      ('${aliceUnrated}', '${tenantA}', '${aliceChat}', '${alice}', 'assistant', 'Nobody [1].', 'answered');
    insert into citations (tenant_id, message_id, user_id, source_number, sentence_start,
                           sentence_end, verdict) values
      ('${tenantA}', '${aliceAnswer}', '${alice}', 1, 0, 13, 'supported');
    insert into feedback (tenant_id, message_id, user_id, rating, reason) values
      ('${tenantA}', '${aliceAnswer}', '${alice}', 'down', 'incomplete');
  `);
});

afterAll(async () => {
  await Promise.all([ownerPool.end(), appPool.end(), authPool.end()]);
});

async function tenantIdsIn(table: string, context: Parameters<typeof asApp>[0]) {
  return asApp(context, async (client) => {
    // Deliberately no WHERE clause: RLS alone must scope the result.
    const { rows } = await client.query<{ tenant_id: string }>(`select tenant_id from ${table}`);
    return rows.map((row) => row.tenant_id);
  });
}

describe('fail closed without tenant context', () => {
  it.each([...tenantTables, 'tenants', 'users'])('%s returns no rows', async (table) => {
    const count = await asApp({}, async (client) => {
      const { rows } = await client.query<{ n: number }>(`select count(*)::int as n from ${table}`);
      return rows[0]?.n;
    });
    expect(count).toBe(0);
  });

  it("treats the '' left behind by an ended transaction as no tenant", async () => {
    const client = await appPool.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.tenant_id', $1, true)", [tenantA]);
      await client.query('commit');

      const setting = await client.query<{ v: string }>(
        "select current_setting('app.tenant_id', true) as v",
      );
      expect(setting.rows[0]?.v).toBe('');
      const { rows } = await client.query('select * from groups');
      expect(rows).toHaveLength(0);
    } finally {
      client.release();
    }
  });
});

describe('tenant isolation', () => {
  it.each(tenantTables)('%s only returns rows of the current tenant', async (table) => {
    const seenByA = await tenantIdsIn(table, { tenantId: tenantA });
    const seenByB = await tenantIdsIn(table, { tenantId: tenantB });

    expect(seenByA.length).toBeGreaterThan(0);
    expect(new Set(seenByA)).toEqual(new Set([tenantA]));
    expect(new Set(seenByB)).toEqual(new Set([tenantB]));
  });

  it('tenants only exposes the current tenant', async () => {
    const ids = await asApp({ tenantId: tenantA }, async (client) => {
      const { rows } = await client.query<{ id: string }>('select id from tenants');
      return rows.map((row) => row.id);
    });
    expect(ids).toEqual([tenantA]);
  });

  it('rejects inserting a row for another tenant', async () => {
    await expect(
      asApp({ tenantId: tenantA }, (client) =>
        client.query('insert into groups (tenant_id, name) values ($1, $2)', [tenantB, 'Sneaky']),
      ),
    ).rejects.toMatchObject({ code: PG.insufficientPrivilege });
  });

  it('rejects moving a row into another tenant', async () => {
    await expect(
      asApp({ tenantId: tenantA }, (client) =>
        client.query('update groups set tenant_id = $1 where id = $2', [tenantB, groupA]),
      ),
    ).rejects.toMatchObject({ code: PG.insufficientPrivilege });
  });

  it("cannot update or delete another tenant's rows (they are invisible)", async () => {
    const affected = await asApp({ tenantId: tenantA }, async (client) => {
      const updated = await client.query("update groups set name = 'Owned' where id = $1", [
        groupB,
      ]);
      const deleted = await client.query('delete from groups where id = $1', [groupB]);
      return [updated.rowCount, deleted.rowCount];
    });
    expect(affected).toEqual([0, 0]);
  });

  it("rejects adding another tenant's user to a group", async () => {
    // bob belongs only to tenant B; the composite FK requires a membership in tenant A.
    await expect(
      asApp({ tenantId: tenantA }, (client) =>
        client.query(
          'insert into group_members (tenant_id, group_id, user_id) values ($1, $2, $3)',
          [tenantA, groupA, bob],
        ),
      ),
    ).rejects.toMatchObject({ code: PG.foreignKeyViolation });
  });

  it('allows creating a workspace by setting the new tenant id first', async () => {
    const newTenant = '00000000-0000-4000-8000-0000000000cc';
    const created = await asApp({ tenantId: newTenant }, async (client) => {
      await client.query("insert into tenants (id, name, slug) values ($1, 'New', 'new-ws')", [
        newTenant,
      ]);
      const { rows } = await client.query<{ id: string }>('select id from tenants');
      return rows;
    });
    expect(created).toEqual([{ id: newTenant }]);
  });
});

describe('usage_events is append-only (recorded spend cannot be rewritten)', () => {
  it('allows recording a call for the current tenant only', async () => {
    const insert = (tenantId: string) =>
      asApp({ tenantId: tenantA }, (client) =>
        client.query(
          `insert into usage_events (tenant_id, operation, provider, model, cost_usd, latency_ms)
           values ($1, 'test', 'openai', 'm', 0, 1)`,
          [tenantId],
        ),
      );
    expect((await insert(tenantA)).rowCount).toBe(1);
    await expect(insert(tenantB)).rejects.toMatchObject({ code: PG.insufficientPrivilege });
  });

  it.each([['update usage_events set cost_usd = 0'], ['delete from usage_events']])(
    'denies: %s',
    async (statement) => {
      await expect(
        asApp({ tenantId: tenantA }, (client) => client.query(statement)),
      ).rejects.toMatchObject({ code: PG.insufficientPrivilege });
    },
  );
});

describe('cost_reservations are taken and released, never edited', () => {
  it('denies changing a reservation, even in the current tenant', async () => {
    await expect(
      asApp({ tenantId: tenantA }, (client) =>
        client.query('update cost_reservations set amount_usd = 0'),
      ),
    ).rejects.toMatchObject({ code: PG.insufficientPrivilege });
  });

  it("can't release another workspace's reservations", async () => {
    const deleted = await asApp({ tenantId: tenantA }, (client) =>
      client.query('delete from cost_reservations where tenant_id = $1', [tenantB]),
    );
    expect(deleted.rowCount).toBe(0);
  });
});

describe('audit_log is append-only', () => {
  it('allows inserting for the current tenant', async () => {
    const inserted = await asApp({ tenantId: tenantA }, async (client) => {
      const { rowCount } = await client.query(
        "insert into audit_log (tenant_id, action, target_type) values ($1, 'test', 'test')",
        [tenantA],
      );
      return rowCount;
    });
    expect(inserted).toBe(1);
  });

  it.each([["update audit_log set action = 'tampered'"], ['delete from audit_log']])(
    'denies: %s',
    async (statement) => {
      await expect(
        asApp({ tenantId: tenantA }, (client) => client.query(statement)),
      ).rejects.toMatchObject({ code: PG.insufficientPrivilege });
    },
  );
});

describe('users', () => {
  async function visibleUsers(context: Parameters<typeof asApp>[0]) {
    return asApp(context, async (client) => {
      const { rows } = await client.query<{ id: string }>('select id from users order by id');
      return rows.map((row) => row.id).sort();
    });
  }

  it('shows yourself and members of the current tenant only', async () => {
    expect(await visibleUsers({ tenantId: tenantA, userId: alice })).toEqual([alice, carol].sort());
    expect(await visibleUsers({ tenantId: tenantB, userId: bob })).not.toContain(alice);
  });

  it('cannot update another user', async () => {
    const rowCount = await asApp({ tenantId: tenantA, userId: alice }, async (client) => {
      const result = await client.query("update users set name = 'Hacked' where id = $1", [carol]);
      return result.rowCount;
    });
    expect(rowCount).toBe(0);
  });

  it('cannot create or delete users', async () => {
    await expect(
      asApp({ tenantId: tenantA, userId: alice }, (client) =>
        client.query("insert into users (name, email) values ('Eve', 'eve@x.test')"),
      ),
    ).rejects.toMatchObject({ code: PG.insufficientPrivilege });

    const deleted = await asApp({ tenantId: tenantA, userId: alice }, async (client) => {
      const result = await client.query('delete from users where id = $1', [alice]);
      return result.rowCount;
    });
    expect(deleted).toBe(0);
  });
});

describe('workspace switcher (user context, no tenant)', () => {
  it("lists only the user's own memberships and tenants", async () => {
    const { tenantIds, membershipUsers } = await asApp({ userId: carol }, async (client) => {
      const tenantsResult = await client.query<{ id: string }>('select id from tenants');
      const membershipsResult = await client.query<{ user_id: string }>(
        'select user_id from memberships',
      );
      return {
        tenantIds: tenantsResult.rows.map((row) => row.id).sort(),
        membershipUsers: new Set(membershipsResult.rows.map((row) => row.user_id)),
      };
    });

    expect(tenantIds).toEqual([tenantA, tenantB].sort());
    expect(membershipUsers).toEqual(new Set([carol]));
  });

  it('does not expose groups or audit entries without a tenant', async () => {
    expect(await tenantIdsIn('groups', { userId: carol })).toEqual([]);
    expect(await tenantIdsIn('audit_log', { userId: carol })).toEqual([]);
  });
});

describe('catalog guards', () => {
  // Tables in `public` that intentionally have no RLS. Keep empty unless there is a reason.
  const rlsExempt: string[] = [];

  it('every public table has RLS enabled and at least one policy', async () => {
    const { rows } = await ownerPool.query<{ table: string; rls: boolean; policies: number }>(`
      select c.relname as table, c.relrowsecurity as rls,
             (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
    `);
    const unprotected = rows.filter(
      (row) => !rlsExempt.includes(row.table) && (!row.rls || row.policies === 0),
    );

    expect(rows.length).toBeGreaterThan(0);
    expect(unprotected).toEqual([]);
  });

  it('the app role cannot bypass RLS and owns nothing', async () => {
    const { rows } = await appPool.query<{
      rolsuper: boolean;
      rolbypassrls: boolean;
      owned: number;
    }>(`
      select r.rolsuper, r.rolbypassrls,
             (select count(*)::int from pg_class c where c.relowner = r.oid) as owned
      from pg_roles r where r.rolname = current_user
    `);
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, owned: 0 });
  });

  it('the app role cannot change the schema', async () => {
    await expect(appPool.query('create table sneaky (id int)')).rejects.toMatchObject({
      code: PG.insufficientPrivilege,
    });
    await expect(
      appPool.query('alter table groups disable row level security'),
    ).rejects.toMatchObject({ code: PG.insufficientPrivilege });
  });
});

describe('auth secrets are closed to the app role', () => {
  it.each(['sessions', 'accounts', 'verifications'])('denies any access to %s', async (table) => {
    await expect(
      asApp({ tenantId: tenantA, userId: alice }, (client) =>
        client.query(`select * from ${table}`),
      ),
    ).rejects.toMatchObject({ code: PG.insufficientPrivilege });
  });
});

describe('the auth role (Better Auth) only reaches auth tables', () => {
  it.each([
    'groups',
    'group_members',
    'audit_log',
    'usage_events',
    'cost_reservations',
    ...documentTables,
  ])('denies reading %s', async (table) => {
    await expect(authPool.query(`select * from ${table}`)).rejects.toMatchObject({
      code: PG.insufficientPrivilege,
    });
  });

  it('denies writing tenant data', async () => {
    await expect(
      authPool.query('insert into groups (tenant_id, name) values ($1, $2)', [tenantA, 'Sneaky']),
    ).rejects.toMatchObject({ code: PG.insufficientPrivilege });
  });

  it('has no table privileges beyond the auth tables', async () => {
    const { rows } = await authPool.query<{ table_name: string }>(`
      select distinct table_name from information_schema.table_privileges
      where grantee = 'evidence_auth' and table_schema = 'public'
      order by table_name
    `);
    expect(rows.map((row) => row.table_name)).toEqual([
      'accounts',
      'demo_workspaces',
      'invitations',
      'memberships',
      'sessions',
      'site_access_codes',
      'tenants',
      'users',
      'verifications',
    ]);
  });

  it('can read across tenants on the auth tables (sign-in and workspace lists need it)', async () => {
    const { rows } = await authPool.query<{ tenant_id: string }>(
      'select distinct tenant_id from memberships where tenant_id = any($1)',
      [[tenantA, tenantB]],
    );
    expect(new Set(rows.map((row) => row.tenant_id))).toEqual(new Set([tenantA, tenantB]));
  });

  it('cannot bypass RLS or own anything', async () => {
    const { rows } = await authPool.query<{
      rolsuper: boolean;
      rolbypassrls: boolean;
      owned: number;
    }>(`
      select r.rolsuper, r.rolbypassrls,
             (select count(*)::int from pg_class c where c.relowner = r.oid) as owned
      from pg_roles r where r.rolname = current_user
    `);
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, owned: 0 });
  });
});

describe('conversations are private to their author', () => {
  const count = (client: Parameters<Parameters<typeof asApp>[1]>[0], table: string) =>
    client
      .query<{ n: number }>(`select count(*)::int as n from ${table}`)
      .then((r) => r.rows[0]?.n);

  it('shows a member only their own conversations and messages, even the workspace owner', async () => {
    await asApp({ tenantId: tenantA, userId: alice }, async (client) => {
      const { rows } = await client.query<{ id: string }>('select id from conversations');
      expect(rows.map((r) => r.id)).toEqual([aliceChat]);
      // Her question and its two answers.
      expect(await count(client, 'messages')).toBe(3);
    });
  });

  it('shows nothing without a user, or in another tenant', async () => {
    await asApp({ tenantId: tenantA }, async (client) => {
      expect(await count(client, 'conversations')).toBe(0);
      expect(await count(client, 'messages')).toBe(0);
    });
    // Carol is also a member of B, where she has no conversations.
    await asApp({ tenantId: tenantB, userId: carol }, async (client) => {
      expect(await count(client, 'conversations')).toBe(0);
    });
  });

  it("can't write into or change another member's conversation", async () => {
    await asApp({ tenantId: tenantA, userId: carol }, async (client) => {
      await expect(
        client.query(
          `insert into messages (tenant_id, conversation_id, user_id, role, content)
           values ($1, $2, $3, 'user', 'injected')`,
          [tenantA, aliceChat, alice],
        ),
      ).rejects.toMatchObject({ code: PG.insufficientPrivilege });
    });
    await asApp({ tenantId: tenantA, userId: carol }, async (client) => {
      const updated = await client.query('update conversations set title = $1 where id = $2', [
        'mine now',
        aliceChat,
      ]);
      expect(updated.rowCount).toBe(0);
      const deleted = await client.query('delete from messages where conversation_id = $1', [
        aliceChat,
      ]);
      expect(deleted.rowCount).toBe(0);
    });
  });

  it("can't attach a message as yourself to someone else's conversation", async () => {
    await asApp({ tenantId: tenantA, userId: carol }, async (client) => {
      // Passes the policy (it's Carol's row), but the FK includes the author.
      await expect(
        client.query(
          `insert into messages (tenant_id, conversation_id, user_id, role, content)
           values ($1, $2, $3, 'user', 'injected')`,
          [tenantA, aliceChat, carol],
        ),
      ).rejects.toMatchObject({ code: PG.foreignKeyViolation });
    });
  });

  it('requires a status on assistant messages only', async () => {
    await asApp({ tenantId: tenantA, userId: carol }, async (client) => {
      await expect(
        client.query(
          `insert into messages (tenant_id, conversation_id, user_id, role, content)
           values ($1, $2, $3, 'assistant', 'no status')`,
          [tenantA, carolChat, carol],
        ),
      ).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
    });
  });
});

describe('citations are private like their message', () => {
  it("shows a member only their own answers' citations", async () => {
    await asApp({ tenantId: tenantA, userId: alice }, async (client) => {
      const { rows } = await client.query<{ verdict: string; supported: boolean }>(
        'select verdict, supported from citations',
      );
      expect(rows).toEqual([{ verdict: 'supported', supported: true }]);
    });
    await asApp({ tenantId: tenantA, userId: carol }, async (client) => {
      expect((await client.query('select 1 from citations')).rowCount).toBe(0);
    });
  });

  it("can't add a citation to someone else's answer, as them or as yourself", async () => {
    const insert = (userId: string) =>
      asApp({ tenantId: tenantA, userId: carol }, (client) =>
        client.query(
          `insert into citations (tenant_id, message_id, user_id, source_number, sentence_start,
                                  sentence_end, verdict)
           values ($1, $2, $3, 1, 0, 5, 'supported')`,
          [tenantA, aliceAnswer, userId],
        ),
      );
    await expect(insert(alice)).rejects.toMatchObject({ code: PG.insufficientPrivilege });
    await expect(insert(carol)).rejects.toMatchObject({ code: PG.foreignKeyViolation });
  });

  it("derives supported from the verdict, so they can't disagree", async () => {
    await asApp({ tenantId: tenantA, userId: alice }, async (client) => {
      await expect(
        client.query('update citations set supported = false where message_id = $1', [aliceAnswer]),
      ).rejects.toMatchObject({ code: '428C9' });
    });
  });
});

describe('feedback is private like its message', () => {
  it('shows a member only their own feedback, even to the workspace owner', async () => {
    await asApp({ tenantId: tenantA, userId: alice }, async (client) => {
      const { rows } = await client.query('select rating, reason from feedback');
      expect(rows).toEqual([{ rating: 'down', reason: 'incomplete' }]);
    });
    // Carol is a member of A; Alice owns A but Carol sees nothing of hers, nor does B.
    await asApp({ tenantId: tenantA, userId: carol }, async (client) => {
      expect((await client.query('select 1 from feedback')).rowCount).toBe(0);
      const updated = await client.query("update feedback set rating = 'up', reason = null");
      expect(updated.rowCount).toBe(0);
    });
    await asApp({ tenantId: tenantB, userId: alice }, async (client) => {
      expect((await client.query('select 1 from feedback')).rowCount).toBe(0);
    });
  });

  it("can't rate someone else's answer, as them or as yourself", async () => {
    const insert = (userId: string) =>
      asApp({ tenantId: tenantA, userId: carol }, (client) =>
        client.query(
          `insert into feedback (tenant_id, message_id, user_id, rating) values ($1, $2, $3, 'up')`,
          [tenantA, aliceUnrated, userId],
        ),
      );
    await expect(insert(alice)).rejects.toMatchObject({ code: PG.insufficientPrivilege });
    await expect(insert(carol)).rejects.toMatchObject({ code: PG.foreignKeyViolation });
  });

  it('allows a reason only with a thumbs-down', async () => {
    await asApp({ tenantId: tenantA, userId: alice }, async (client) => {
      await expect(
        client.query("update feedback set rating = 'up' where message_id = $1", [aliceAnswer]),
      ).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
    });
  });
});
