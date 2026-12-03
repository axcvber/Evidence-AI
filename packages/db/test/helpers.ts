import pg from 'pg';
import { loadTestEnv } from '../env.js';

const env = loadTestEnv();

/** Owner connection: fixtures only. The owner is not subject to RLS. */
export const ownerPool = new pg.Pool({ connectionString: env.TEST_DATABASE_OWNER_URL, max: 2 });
/** Application connection: everything under test runs through this role. */
export const appPool = new pg.Pool({ connectionString: env.TEST_DATABASE_URL, max: 4 });
/** Better Auth's connection role. */
export const authPool = new pg.Pool({ connectionString: env.TEST_AUTH_DATABASE_URL, max: 2 });

export interface AppContext {
  tenantId?: string;
  userId?: string;
}

/**
 * Runs `fn` as evidence_app in a transaction with the given context set the same way the
 * tenant-context helper will (transaction-local set_config), then rolls back so fixtures
 * stay untouched.
 */
export async function asApp<T>(
  context: AppContext,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await appPool.connect();
  try {
    await client.query('begin');
    await client.query(
      "select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
      [context.tenantId ?? '', context.userId ?? ''],
    );
    return await fn(client);
  } finally {
    await client.query('rollback');
    client.release();
  }
}

/** Postgres SQLSTATE codes the tests expect. */
export const PG = {
  insufficientPrivilege: '42501', // includes "new row violates row-level security policy"
  foreignKeyViolation: '23503',
} as const;

export const PG_CHECK_VIOLATION = '23514';
export const PG_UNIQUE_VIOLATION = '23505';

/** A 1536-dimension embedding literal for fixtures. */
export const fakeEmbedding = `array_fill(0.1::real, array[1536])::vector`;

export const sha256Of = (n: number) => n.toString(16).padStart(64, '0');

export interface DocumentFixture {
  tenantId: string;
  collectionId: string;
  documentId: string;
  versionId: string;
  /** Becomes the ACL copy on the chunk. */
  principals: string[];
  /** Makes the version the document's current one (default true). */
  current?: boolean;
  version?: number;
  aclPending?: boolean;
}

/**
 * SQL (for the owner pool) inserting a document with one version and one chunk. The
 * collection must exist. The document's ACL rows are left to the caller.
 */
export function documentFixtureSql(f: DocumentFixture): string {
  const version = f.version ?? 1;
  const principals = `array[${f.principals.map((p) => `'${p}'`).join(',')}]::text[]`;
  return `
    insert into documents (id, tenant_id, collection_id, title, acl_pending, acl_pending_since)
      values ('${f.documentId}', '${f.tenantId}', '${f.collectionId}', 'Doc ${f.documentId}',
              ${f.aclPending ?? false}, ${f.aclPending ? 'now()' : 'null'})
      on conflict (id) do nothing;
    insert into document_versions
        (id, tenant_id, document_id, version, s3_key, file_name, mime_type, size_bytes, content_hash, status)
      values ('${f.versionId}', '${f.tenantId}', '${f.documentId}', ${version},
              'test/${f.versionId}', 'doc.md', 'text/markdown', 10, '${sha256Of(version)}', 'ready');
    insert into chunks
        (tenant_id, document_id, version_id, chunk_index, text, text_hash, token_count,
         char_start, char_end, embedding, embedding_model, allowed_principals)
      values ('${f.tenantId}', '${f.documentId}', '${f.versionId}', 0,
              'Salary bands for 2026 version ${version}', '${sha256Of(version)}', 8, 0, 30,
              ${fakeEmbedding}, 'test', ${principals});
    ${
      (f.current ?? true)
        ? `update documents set current_version_id = '${f.versionId}' where id = '${f.documentId}';`
        : ''
    }
  `;
}
