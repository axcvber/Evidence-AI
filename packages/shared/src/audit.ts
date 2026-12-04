import { z } from 'zod';

// The audit log records changes to who can see what: document sharing and group membership.
// Entries are written in the same transaction as the change, are append-only (the app role
// can't update or delete them) and are visible to admins.

/** A principal as it was when the entry was written, with a name for display. */
export const auditPrincipalSchema = z.object({ principal: z.string(), label: z.string() });

export type AuditPrincipal = z.output<typeof auditPrincipalSchema>;

/** Each action, what its target is, and the metadata it carries. */
export const auditActions = {
  'document.sharing_changed': {
    targetType: 'document',
    metadata: z.object({
      before: z.array(auditPrincipalSchema),
      after: z.array(auditPrincipalSchema),
    }),
  },
  'group.member_added': {
    targetType: 'group',
    metadata: z.object({ userId: z.uuid() }),
  },
  'group.member_removed': {
    targetType: 'group',
    metadata: z.object({ userId: z.uuid() }),
  },
} as const;

export type AuditAction = keyof typeof auditActions;

export const auditActionNames = Object.keys(auditActions) as [AuditAction, ...AuditAction[]];

export const auditActionSchema = z.enum(auditActionNames);

/** One entry to write: its action decides the target type and the metadata's shape. */
export type AuditEvent = {
  [A in AuditAction]: {
    action: A;
    targetId: string;
    metadata: z.input<(typeof auditActions)[A]['metadata']>;
  };
}[AuditAction];
