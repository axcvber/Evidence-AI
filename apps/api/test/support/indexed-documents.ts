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

/** Who a test document is shared with: the workspace, a group or one user. */
export type TestPrincipal = 'workspace' | { groupId: string } | { userId: string };

const encode = (p: TestPrincipal) =>
  p === 'workspace' ? 'workspace' : 'groupId' in p ? `group:${p.groupId}` : `user:${p.userId}`;

/**
 * A ready, current document with one chunk, written as the worker would (owner connection),
 * shared with the whole workspace, one group (`groupId`) or the given `principals`.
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
    principals?: TestPrincipal[];
  },
): Promise<string> {
  const { tenantId, collectionId, title, groupId } = input;
  const principals =
    input.principals ?? (groupId ? [{ groupId }] : (['workspace'] as TestPrincipal[]));
  const documentId = randomUUID();
  await owner.execute(sql`
    insert into documents (id, tenant_id, collection_id, title)
    values (${documentId}, ${tenantId}, ${collectionId}, ${title})`);
  await addIndexedVersion(owner, { ...input, documentId, version: 1, principals });
  // The ACL the chunk's principals are a copy of (document endpoints read this one).
  for (const principal of principals) {
    const type =
      principal === 'workspace' ? 'workspace' : 'groupId' in principal ? 'group' : 'user';
    const group = principal !== 'workspace' && 'groupId' in principal ? principal.groupId : null;
    const user = principal !== 'workspace' && 'userId' in principal ? principal.userId : null;
    await owner.execute(sql`
      insert into document_acl (tenant_id, document_id, principal_type, group_id, user_id)
      values (${tenantId}, ${documentId}, ${type}, ${group}, ${user})`);
  }
  return documentId;
}

/**
 * A version of an existing document with one chunk carrying `principals`. It becomes the
 * current version unless `current` is false (an older one, or a newer one still indexing).
 */
export async function addIndexedVersion(
  owner: Database,
  input: {
    tenantId: string;
    documentId: string;
    version: number;
    text: string;
    vector: string;
    principals: TestPrincipal[];
    status?: 'ready' | 'parsing';
    current?: boolean;
  },
): Promise<{ versionId: string; chunkId: string }> {
  const { tenantId, documentId, version, text, vector } = input;
  const versionId = randomUUID();
  const chunkId = randomUUID();
  const principals = `{${input.principals.map(encode).join(',')}}`;
  await owner.execute(sql`
    insert into document_versions (id, tenant_id, document_id, version, s3_key, file_name,
                                   mime_type, size_bytes, content_hash, status)
    values (${versionId}, ${tenantId}, ${documentId}, ${version}, ${`test/${versionId}`},
            'doc.md', 'text/markdown', 10, repeat(${String(version % 10)}, 64),
            ${input.status ?? 'ready'})`);
  await owner.execute(sql`
    insert into chunks (id, tenant_id, document_id, version_id, chunk_index, text, text_hash,
                        token_count, char_start, char_end, embedding, embedding_model,
                        allowed_principals)
    values (${chunkId}, ${tenantId}, ${documentId}, ${versionId}, 0, ${text}, repeat('b', 64),
            5, 0, ${text.length}, ${vector}::vector, 'fake-embedding', ${principals}::text[])`);
  if (input.current !== false) {
    await owner.execute(
      sql`update documents set current_version_id = ${versionId} where id = ${documentId}`,
    );
  }
  return { versionId, chunkId };
}
