import { randomUUID } from 'node:crypto';
import { createFakeEmbedder } from '@evidence/ai';
import type { Database } from '@evidence/db';
import { sql } from 'drizzle-orm';

// The same fake embedder the test app uses: same text, same vector.
const embedder = createFakeEmbedder();

/** The fake embedder's vector for `text`, as a pgvector literal. */
export async function vectorOf(text: string): Promise<string> {
  const [vector] = (await embedder.embed([text])).embeddings;
  return `[${(vector ?? []).join(',')}]`;
}

/**
 * A ready, current document with one chunk, written as the worker would (owner connection),
 * shared with the whole workspace or with one group.
 */
export async function addIndexedDocument(
  owner: Database,
  input: {
    tenantId: string;
    collectionId: string;
    title: string;
    text: string;
    vector: string;
    groupId?: string;
  },
): Promise<string> {
  const { tenantId, collectionId, title, text, vector, groupId } = input;
  const documentId = randomUUID();
  const versionId = randomUUID();
  await owner.execute(sql`
    insert into documents (id, tenant_id, collection_id, title)
    values (${documentId}, ${tenantId}, ${collectionId}, ${title})`);
  await owner.execute(sql`
    insert into document_versions (id, tenant_id, document_id, version, s3_key, file_name,
                                   mime_type, size_bytes, content_hash, status)
    values (${versionId}, ${tenantId}, ${documentId}, 1, ${`test/${versionId}`}, 'doc.md',
            'text/markdown', 10, repeat('a', 64), 'ready')`);
  await owner.execute(sql`
    insert into chunks (tenant_id, document_id, version_id, chunk_index, text, text_hash,
                        token_count, char_start, char_end, embedding, embedding_model,
                        allowed_principals)
    values (${tenantId}, ${documentId}, ${versionId}, 0, ${text}, repeat('b', 64), 5, 0,
            ${text.length}, ${vector}::vector, 'fake-embedding',
            ${`{${groupId ? `group:${groupId}` : 'workspace'}}`}::text[])`);
  await owner.execute(
    sql`update documents set current_version_id = ${versionId} where id = ${documentId}`,
  );
  // The ACL the chunk's principals are a copy of (document endpoints read this one).
  await owner.execute(sql`
    insert into document_acl (tenant_id, document_id, principal_type, group_id)
    values (${tenantId}, ${documentId}, ${groupId ? 'group' : 'workspace'}, ${groupId ?? null})`);
  return documentId;
}
