import { chunks, Database, documentAcl, documents } from '@evidence/db';
import { AclEntry, aclToPrincipals, reindexAclJobSchema } from '@evidence/shared';
import { eq } from 'drizzle-orm';
import { runTenantJob } from '../tenancy/run-tenant-job.js';

export type ReindexAclOutcome =
  { status: 'reindexed'; chunks: number } | { status: 'skipped'; reason: string };

/**
 * Copies a document's sharing onto the chunks of all its versions and makes it searchable
 * again, in one transaction. The document row is locked first, as a sharing change and
 * ingestion's chunk write do, so the sharing read here is the latest committed one: a change
 * made after this job ran sets `acl_pending` again and queues its own job. Running it twice
 * does no harm.
 */
export function processReindexAcl(db: Database, rawPayload: unknown): Promise<ReindexAclOutcome> {
  return runTenantJob(db, reindexAclJobSchema, rawPayload, async (tx, job) => {
    const [document] = await tx
      .select({ id: documents.id, aclPending: documents.aclPending })
      .from(documents)
      .where(eq(documents.id, job.documentId))
      .for('update');
    if (!document) return { status: 'skipped', reason: 'document not found' };
    if (!document.aclPending) return { status: 'skipped', reason: 'sharing already applied' };

    const acl = await tx
      .select({
        principalType: documentAcl.principalType,
        groupId: documentAcl.groupId,
        userId: documentAcl.userId,
      })
      .from(documentAcl)
      .where(eq(documentAcl.documentId, job.documentId));
    const allowedPrincipals = aclToPrincipals(acl as AclEntry[]);
    // The API never saves an empty sharing; if one appears, the document stays hidden.
    if (allowedPrincipals.length === 0) throw new Error('Document is shared with nobody');

    const updated = await tx
      .update(chunks)
      .set({ allowedPrincipals })
      .where(eq(chunks.documentId, job.documentId))
      .returning({ id: chunks.id });
    await tx
      .update(documents)
      .set({ aclPending: false, aclPendingSince: null })
      .where(eq(documents.id, job.documentId));
    return { status: 'reindexed', chunks: updated.length };
  });
}
