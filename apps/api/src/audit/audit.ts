import { auditLog, groups, type Transaction, users } from '@evidence/db';
import {
  auditActions,
  type AuditEvent,
  type AuditPrincipal,
  PRINCIPAL_WORKSPACE,
} from '@evidence/shared';
import { inArray } from 'drizzle-orm';

/**
 * Appends one entry to the audit log, in the given tenant transaction: written together with
 * the change it records, or not at all. The metadata is checked against the action's schema.
 */
export async function recordAudit(
  tx: Transaction,
  context: { tenantId: string; actorUserId: string | null },
  event: AuditEvent,
): Promise<void> {
  const definition = auditActions[event.action];
  await tx.insert(auditLog).values({
    tenantId: context.tenantId,
    actorUserId: context.actorUserId,
    action: event.action,
    targetType: definition.targetType,
    targetId: event.targetId,
    metadata: definition.metadata.parse(event.metadata) as Record<string, unknown>,
  });
}

/**
 * Principals with the names they have now, so an entry still reads correctly after a group
 * is renamed or deleted. Unknown ids keep the id as their label.
 */
export async function principalLabels(
  tx: Transaction,
  principals: readonly string[],
): Promise<AuditPrincipal[]> {
  const idsOf = (prefix: string) =>
    principals.filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length));
  const groupIds = idsOf('group:');
  const userIds = idsOf('user:');
  const names = new Map<string, string>();
  if (groupIds.length > 0) {
    const rows = await tx
      .select({ id: groups.id, name: groups.name })
      .from(groups)
      .where(inArray(groups.id, groupIds));
    for (const row of rows) names.set(`group:${row.id}`, row.name);
  }
  if (userIds.length > 0) {
    const rows = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, userIds));
    for (const row of rows) names.set(`user:${row.id}`, row.name);
  }
  return principals.map((principal) => ({
    principal,
    label:
      principal === PRINCIPAL_WORKSPACE
        ? 'Everyone in the workspace'
        : (names.get(principal) ?? principal),
  }));
}
