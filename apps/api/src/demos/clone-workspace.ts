import { randomUUID } from 'node:crypto';
import type { Database, DemoPersonaIds, Transaction } from '@evidence/db';
import { withTenantContext } from '@evidence/db';
import { sql } from 'drizzle-orm';
import { ObjectStorage } from '../storage/object-storage.js';

// Copies a workspace's content into another (PHASES 5.6: a user demo is a copy of the
// template). The source is read in its own tenant transactions and the copy is written in one
// transaction of the target tenant, so RLS applies to both sides and no SQL spans two tenants;
// a failed copy leaves no rows and its copied files are deleted.
//
// Every row gets a new id. References are rewritten by value: any UUID of a copied row, the
// source tenant or a source persona found in any column (uuid, text, array or JSON) becomes its
// new value. That covers foreign keys, chunk ids in message sources, citations, eval results
// and shared answers, `group:<id>` / `user:<id>` principals, audit metadata and storage keys.
// Timestamps move forward together so the newest row is "now". Usage events are not copied:
// the template's spend isn't the demo's.

/** Rows readable as the workspace, in the order their foreign keys need. */
const WORKSPACE_TABLES = [
  'collections',
  'groups',
  'group_members',
  'documents',
  'document_versions',
  'document_acl',
  'chunks',
  'eval_sets',
  'eval_cases',
  'eval_runs',
  'eval_results',
  'eval_candidates',
  'audit_log',
] as const;

/** Rows private to their author (owner_only RLS): read and written as each persona. */
const PERSONA_TABLES = ['conversations', 'messages', 'citations', 'feedback'] as const;

type Table = (typeof WORKSPACE_TABLES)[number] | (typeof PERSONA_TABLES)[number];
type Row = Record<string, unknown>;

const BATCH = 200;
const COPY_CONCURRENCY = 8;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const PERSONAS = ['owner', 'hr', 'engineering'] as const;

export interface CloneEnd {
  tenantId: string;
  personas: DemoPersonaIds;
}

export interface CloneResult {
  rows: Partial<Record<Table, number>>;
  files: number;
}

interface SourceRows {
  workspace: Map<Table, Row[]>;
  /** Per source persona id. */
  persona: Map<string, Map<Table, Row[]>>;
}

interface ColumnInfo {
  /** Generated and identity columns: never written, the database fills them. */
  skip: Set<string>;
  timestamps: Set<string>;
}

export async function cloneWorkspace(
  db: Database,
  storage: ObjectStorage,
  source: CloneEnd,
  target: CloneEnd,
  now = new Date(),
): Promise<CloneResult> {
  const columns = await columnInfo(db, source.tenantId);
  const rows = await readSource(db, source);
  const remap = remapper(rows, source, target);
  const shift = timeShift(rows, columns, now);
  const convert = (table: Table, row: Row) => shift(table, remap(row) as Row);

  const workspace = new Map(
    [...rows.workspace].map(([table, list]) => [table, list.map((row) => convert(table, row))]),
  );
  const persona = new Map(
    [...rows.persona].map(([id, tables]) => [
      remap(id) as string,
      new Map([...tables].map(([table, list]) => [table, list.map((row) => convert(table, row))])),
    ]),
  );

  const versions = rows.workspace.get('document_versions') ?? [];
  const copies = versions.map((version) => ({
    from: String(version.s3_key),
    to: String(remap(version.s3_key)),
  }));
  try {
    await copyFiles(storage, copies);
    const counts = await writeTarget(db, target, columns, workspace, persona);
    return { rows: counts, files: copies.length };
  } catch (error) {
    // Nothing was committed: remove the copies so the failed clone leaves nothing behind.
    await storage.deletePrefix(`tenants/${target.tenantId}/`).catch(() => undefined);
    throw error;
  }
}

/** Which columns are generated or identity, and which hold timestamps, per table. */
async function columnInfo(db: Database, tenantId: string): Promise<Map<string, ColumnInfo>> {
  const result = await withTenantContext(db, { tenantId }, (tx) =>
    tx.execute<{ table_name: string; column_name: string; skip: boolean; timestamp: boolean }>(sql`
      select table_name, column_name,
             is_generated = 'ALWAYS' or is_identity = 'YES' as skip,
             data_type = 'timestamp with time zone' as timestamp
      from information_schema.columns
      where table_schema = 'public'
        and table_name in ${[...WORKSPACE_TABLES, ...PERSONA_TABLES]}`),
  );
  const info = new Map<string, ColumnInfo>();
  for (const row of result.rows) {
    const entry = info.get(row.table_name) ?? { skip: new Set(), timestamps: new Set() };
    if (row.skip) entry.skip.add(row.column_name);
    if (row.timestamp) entry.timestamps.add(row.column_name);
    info.set(row.table_name, entry);
  }
  return info;
}

async function readSource(db: Database, source: CloneEnd): Promise<SourceRows> {
  const workspace = await withTenantContext(db, { tenantId: source.tenantId }, async (tx) => {
    const tables = new Map<Table, Row[]>();
    for (const table of WORKSPACE_TABLES) tables.set(table, await readTable(tx, table));
    return tables;
  });
  const persona = new Map<string, Map<Table, Row[]>>();
  for (const name of PERSONAS) {
    const userId = source.personas[name];
    const tables = await withTenantContext(
      db,
      { tenantId: source.tenantId, userId },
      async (tx) => {
        const own = new Map<Table, Row[]>();
        for (const table of PERSONA_TABLES) own.set(table, await readTable(tx, table));
        return own;
      },
    );
    persona.set(userId, tables);
  }
  return { workspace, persona };
}

/** Every row RLS shows, as JSON, in pages (chunks carry their vectors). */
async function readTable(tx: Transaction, table: Table): Promise<Row[]> {
  const rows: Row[] = [];
  // audit_log and group_members have no uuid id; small tables are read in one go.
  if (table === 'audit_log' || table === 'group_members') {
    const all = await tx.execute<{ row: string }>(
      sql`select row_to_json(t)::text as row from ${sql.identifier(table)} t`,
    );
    return all.rows.map((r) => JSON.parse(r.row) as Row);
  }
  let after: string | null = null;
  for (;;) {
    const page: { rows: { id: string; row: string }[] } = await tx.execute<{
      id: string;
      row: string;
    }>(sql`
      select t.id::text as id, row_to_json(t)::text as row from ${sql.identifier(table)} t
      ${after ? sql`where t.id > ${after}::uuid` : sql``}
      order by t.id limit ${BATCH}`);
    for (const r of page.rows) rows.push(JSON.parse(r.row) as Row);
    const last: { id: string } | undefined = page.rows.at(-1);
    if (!last || page.rows.length < BATCH) return rows;
    after = last.id;
  }
}

/** Rewrites every UUID of a copied row, the source tenant or a source persona. */
function remapper(rows: SourceRows, source: CloneEnd, target: CloneEnd) {
  const ids = new Map<string, string>([[source.tenantId, target.tenantId]]);
  for (const name of PERSONAS) ids.set(source.personas[name], target.personas[name]);
  const tables = [
    ...rows.workspace.values(),
    ...[...rows.persona.values()].flatMap((t) => [...t.values()]),
  ];
  for (const list of tables) {
    for (const row of list) {
      if (typeof row.id === 'string') ids.set(row.id.toLowerCase(), randomUUID());
    }
  }
  const remap = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return value.replace(UUID, (match) => ids.get(match.toLowerCase()) ?? match);
    }
    if (Array.isArray(value)) return value.map(remap);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, remap(v)]));
    }
    return value;
  };
  return remap;
}

/** Moves every timestamp by the same amount, so the newest source row lands on `now`. */
function timeShift(rows: SourceRows, columns: Map<string, ColumnInfo>, now: Date) {
  let newest = 0;
  const each = (table: Table, row: Row, fn: (column: string, time: number) => void) => {
    for (const column of columns.get(table)?.timestamps ?? []) {
      const value = row[column];
      if (typeof value === 'string') fn(column, new Date(value).getTime());
    }
  };
  const visit = (tables: Map<Table, Row[]>) => {
    for (const [table, list] of tables) {
      for (const row of list) each(table, row, (_, time) => (newest = Math.max(newest, time)));
    }
  };
  visit(rows.workspace);
  for (const tables of rows.persona.values()) visit(tables);
  const delta = newest > 0 ? Math.max(0, now.getTime() - newest) : 0;
  return (table: Table, row: Row): Row => {
    const shifted = { ...row };
    each(table, row, (column, time) => {
      shifted[column] = new Date(time + delta).toISOString();
    });
    return shifted;
  };
}

async function copyFiles(storage: ObjectStorage, copies: { from: string; to: string }[]) {
  for (let i = 0; i < copies.length; i += COPY_CONCURRENCY) {
    await Promise.all(
      copies.slice(i, i + COPY_CONCURRENCY).map((copy) => storage.copy(copy.from, copy.to)),
    );
  }
}

async function writeTarget(
  db: Database,
  target: CloneEnd,
  columns: Map<string, ColumnInfo>,
  workspace: Map<Table, Row[]>,
  persona: Map<string, Map<Table, Row[]>>,
): Promise<Partial<Record<Table, number>>> {
  const counts: Partial<Record<Table, number>> = {};
  const add = (table: Table, n: number) => (counts[table] = (counts[table] ?? 0) + n);
  await withTenantContext(db, { tenantId: target.tenantId }, async (tx) => {
    const insert = async (table: Table, rows: Row[]) => {
      await insertRows(tx, table, rows, columns.get(table)?.skip ?? new Set());
      add(table, rows.length);
    };
    const documents = workspace.get('documents') ?? [];
    for (const table of WORKSPACE_TABLES) {
      if (table === 'eval_candidates' || table === 'audit_log') continue;
      const rows = workspace.get(table) ?? [];
      // A document's current version doesn't exist yet: set it once the versions do.
      await insert(
        table,
        table === 'documents' ? rows.map((row) => ({ ...row, current_version_id: null })) : rows,
      );
      if (table === 'document_versions') await setCurrentVersions(tx, documents);
    }
    // Conversations are their author's only: write each persona's as that persona.
    for (const [userId, tables] of persona) {
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      for (const table of PERSONA_TABLES) await insert(table, tables.get(table) ?? []);
    }
    await tx.execute(sql`select set_config('app.user_id', '', true)`);
    await insert('eval_candidates', workspace.get('eval_candidates') ?? []);
    await insert('audit_log', workspace.get('audit_log') ?? []);
  });
  return counts;
}

async function insertRows(tx: Transaction, table: Table, rows: Row[], skip: Set<string>) {
  const first = rows[0];
  if (!first) return;
  const names = Object.keys(first).filter((name) => !skip.has(name));
  const list = sql.join(
    names.map((name) => sql.identifier(name)),
    sql`, `,
  );
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = JSON.stringify(rows.slice(i, i + BATCH));
    await tx.execute(sql`
      insert into ${sql.identifier(table)} (${list})
      select ${list} from jsonb_populate_recordset(null::${sql.identifier(table)}, ${batch}::jsonb)`);
  }
}

async function setCurrentVersions(tx: Transaction, documents: Row[]) {
  const current = documents.filter((row) => typeof row.current_version_id === 'string');
  if (current.length === 0) return;
  await tx.execute(sql`
    update documents d set current_version_id = c.version_id
    from jsonb_to_recordset(${JSON.stringify(
      current.map((row) => ({ id: row.id, version_id: row.current_version_id })),
    )}::jsonb) as c(id uuid, version_id uuid)
    where d.id = c.id`);
}
