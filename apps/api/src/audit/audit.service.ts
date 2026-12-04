import type { AuditAction, AuditEntry } from '@evidence/shared';
import { auditActionSchema } from '@evidence/shared';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { decodeCursor, toPage } from '../common/cursor.js';
import { TenantDb } from '../tenancy/tenant-db.js';

// Extends Record so it fits execute()'s row constraint.
interface AuditRow extends Record<string, unknown> {
  id: string;
  action: string;
  actor_id: string | null;
  actor_name: string | null;
  target_type: string;
  target_id: string | null;
  target_label: string | null;
  subject_id: string | null;
  subject_name: string | null;
  metadata: Record<string, unknown>;
  created_at: string | Date;
}

/** Reading the workspace's audit log (RLS limits it to the current tenant). */
@Injectable()
export class AuditService {
  constructor(private readonly tenantDb: TenantDb) {}

  async list(query: {
    limit: number;
    cursor?: string | undefined;
    action?: AuditAction | undefined;
    targetId?: string | undefined;
  }): Promise<{ items: AuditEntry[]; nextCursor: string | null }> {
    // The id is an identity column: newest first is simply id descending.
    const after = query.cursor ? decodeCursor(query.cursor, 1)[0] : undefined;
    const filters = [
      query.action ? sql`a.action = ${query.action}` : undefined,
      query.targetId ? sql`a.target_id = ${query.targetId}` : undefined,
      after && /^\d+$/.test(after) ? sql`a.id < ${after}::bigint` : undefined,
    ].filter((filter) => filter !== undefined);
    const where = filters.length > 0 ? sql`where ${sql.join(filters, sql` and `)}` : sql``;
    const result = await this.tenantDb.tx.execute<AuditRow>(sql`
      select a.id::text as id, a.action, a.actor_user_id as actor_id, actor.name as actor_name,
             a.target_type, a.target_id,
             case a.target_type
               when 'document' then (select d.title from documents d where d.id::text = a.target_id)
               when 'group' then (select g.name from groups g where g.id::text = a.target_id)
             end as target_label,
             subject.id as subject_id, subject.name as subject_name,
             a.metadata, a.created_at
      from audit_log a
      left join users actor on actor.id = a.actor_user_id
      -- Group entries are about a person (metadata.userId). Users RLS hides people who are no
      -- longer members, so their name is null.
      left join users subject on subject.id::text = a.metadata->>'userId'
      ${where}
      order by a.id desc
      limit ${query.limit + 1}
    `);
    const page = toPage(result.rows, query.limit, (row) => [row.id]);
    return { items: page.items.flatMap(toEntry), nextCursor: page.nextCursor };
  }
}

/** Rows with an action this version doesn't know (written by a newer one) are left out. */
function toEntry(row: AuditRow): AuditEntry[] {
  const action = auditActionSchema.safeParse(row.action);
  if (!action.success) return [];
  return [
    {
      id: row.id,
      action: action.data,
      actor:
        row.actor_id && row.actor_name !== null ? { id: row.actor_id, name: row.actor_name } : null,
      target: { type: row.target_type, id: row.target_id, label: row.target_label },
      subject:
        row.subject_id && row.subject_name !== null
          ? { id: row.subject_id, name: row.subject_name }
          : null,
      metadata: row.metadata,
      createdAt: new Date(row.created_at).toISOString(),
    },
  ];
}
