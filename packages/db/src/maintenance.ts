import { sql } from 'drizzle-orm';
import type { Database } from './client.js';

export interface StaleVersion {
  tenantId: string;
  documentId: string;
  versionId: string;
}

/**
 * Versions in any workspace left `queued` for longer than `olderThanMinutes`: their ingestion
 * job was most likely never enqueued. Goes through the stale_queued_versions function
 * (migration 0007), the app role's only cross-tenant read, which returns IDs only.
 */
export async function staleQueuedVersions(
  db: Database,
  olderThanMinutes: number,
  maxRows: number,
): Promise<StaleVersion[]> {
  const result = await db.execute<{ tenant_id: string; document_id: string; version_id: string }>(
    sql`select * from stale_queued_versions(make_interval(mins => ${olderThanMinutes}), ${maxRows})`,
  );
  return result.rows.map((row) => ({
    tenantId: row.tenant_id,
    documentId: row.document_id,
    versionId: row.version_id,
  }));
}
