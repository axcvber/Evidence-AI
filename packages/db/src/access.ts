import { principalsForUser } from '@evidence/shared';
import { and, eq, SQL, sql } from 'drizzle-orm';
import { chunks, documentAcl, documents, documentVersions } from './schema/documents.js';
import { groupMembers } from './schema/groups.js';
import { memberships } from './schema/memberships.js';
import { currentTenantId } from './schema/rls.js';
import type { Transaction } from './tenant-context.js';

// Document permissions are applied inside the query that reads documents or chunks (never
// after it). RLS already limits every query to the current tenant; these helpers narrow it to
// what the caller may see. Both match no rows when given no principals (fail closed).

/**
 * The principals the user holds in the transaction's tenant: the workspace, themselves and
 * their groups. Empty when they are not a member, so a stale or forged user id sees nothing.
 */
export async function loadUserPrincipals(tx: Transaction, userId: string): Promise<string[]> {
  const [membership] = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.tenantId, currentTenantId)));
  if (!membership) return [];
  const groups = await tx
    .select({ groupId: groupMembers.groupId })
    .from(groupMembers)
    .where(and(eq(groupMembers.userId, userId), eq(groupMembers.tenantId, currentTenantId)));
  return principalsForUser({ userId, groupIds: groups.map((row) => row.groupId) });
}

/**
 * Chunks the principals may retrieve: shared with one of them, from the document's current
 * version (which must be ready), and not waiting for a sharing change to be copied onto them.
 * For `where` clauses of queries on `chunks` (not aliased).
 */
export function searchableChunks(principals: readonly string[]): SQL {
  return sql`(${chunks.allowedPrincipals} && ${textArray(principals)}
    and exists (
      select 1 from ${documents}
      join ${documentVersions} on ${documentVersions.id} = ${documents.currentVersionId}
      where ${documents.id} = ${chunks.documentId}
        and ${documents.currentVersionId} = ${chunks.versionId}
        and ${documentVersions.status} = 'ready'
        and not ${documents.aclPending}
    ))`;
}

/** Documents shared with one of the principals. For `where` clauses on `documents`. */
export function readableDocuments(principals: readonly string[]): SQL {
  // Same encoding as packages/shared principals.ts.
  return sql`exists (
    select 1 from ${documentAcl}
    where ${documentAcl.documentId} = ${documents.id}
      and (case ${documentAcl.principalType}
        when 'workspace' then 'workspace'
        when 'group' then 'group:' || ${documentAcl.groupId}
        when 'user' then 'user:' || ${documentAcl.userId}
      end) = any(${textArray(principals)})
  )`;
}

function textArray(values: readonly string[]): SQL {
  return sql`${sql.param([...values])}::text[]`;
}
