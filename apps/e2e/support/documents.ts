import { randomUUID } from 'node:crypto';
import { createDb } from '@evidence/db';
import { testDatabaseOwnerUrl } from './env.ts';

// No worker runs during e2e, so tests write indexed documents themselves (as the worker
// would) in the seeded "Acme (dev)" workspace.

export async function ownerQuery(text: string, params: unknown[]) {
  const owner = createDb(testDatabaseOwnerUrl(), { max: 1 });
  try {
    return await owner.pool.query(text, params);
  } finally {
    await owner.pool.end();
  }
}

/** A ready, current document with one passage on page 3, shared as given. */
export async function indexedDocument(title: string, text: string, shared: 'workspace' | 'group') {
  const documentId = randomUUID();
  const versionId = randomUUID();
  // A collection of its own, made on first use (parallel workers may race: the upsert keeps
  // one), so it never depends on what other tests left behind.
  const { rows } = await ownerQuery(
    `insert into collections (tenant_id, name)
     select id, 'E2E fixtures' from tenants where slug = 'acme-dev'
     on conflict (tenant_id, name) do update set name = excluded.name
     returning tenant_id, id as collection_id`,
    [],
  );
  const { tenant_id: tenantId, collection_id: collectionId } = rows[0] as {
    tenant_id: string;
    collection_id: string;
  };
  // A group nobody is in: the passage must never be found by the viewer.
  const principal = shared === 'workspace' ? 'workspace' : `group:${randomUUID()}`;
  await ownerQuery(
    `insert into documents (id, tenant_id, collection_id, title) values ($1, $2, $3, $4)`,
    [documentId, tenantId, collectionId, title],
  );
  await ownerQuery(
    `insert into document_versions (id, tenant_id, document_id, version, s3_key, file_name,
                                    mime_type, size_bytes, content_hash, status)
     values ($1, $2, $3, 1, $4, 'remote-work.pdf', 'application/pdf', 10, repeat('a', 64),
             'ready')`,
    [versionId, tenantId, documentId, `e2e/${versionId}`],
  );
  if (shared === 'workspace') {
    await ownerQuery(
      `insert into document_acl (tenant_id, document_id, principal_type)
       values ($1, $2, 'workspace')`,
      [tenantId, documentId],
    );
  }
  await ownerQuery(
    `insert into chunks (tenant_id, document_id, version_id, chunk_index, text, text_hash,
                         token_count, char_start, char_end, page_start, page_end, embedding,
                         embedding_model, allowed_principals)
     values ($1, $2, $3, 0, $4, repeat('b', 64), 10, 0, length($4), 3, 3,
             array_fill(0.01::real, array[1536])::vector, 'fake-embedding', array[$5])`,
    [tenantId, documentId, versionId, text, principal],
  );
  await ownerQuery('update documents set current_version_id = $1 where id = $2', [
    versionId,
    documentId,
  ]);
  return documentId;
}
