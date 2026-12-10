import type { AuditAction, AuditEntry } from '@evidence/shared';

const FORMER = 'a former member';

export const actionLabels: Record<AuditAction, string> = {
  'document.sharing_changed': 'Sharing changed',
  'group.member_added': 'Added to group',
  'group.member_removed': 'Removed from group',
};

/** One entry as a sentence, from what the API returns. */
export function describeAudit(entry: AuditEntry): string {
  const actor = entry.actor?.name ?? FORMER;
  const target = entry.target.label ?? 'a deleted item';
  const subject = entry.subject?.name ?? FORMER;
  switch (entry.action) {
    case 'document.sharing_changed': {
      const after = (entry.metadata as { after?: { label: string }[] }).after ?? [];
      return `${actor} shared “${target}” with ${after.map((p) => p.label).join(', ')}`;
    }
    case 'group.member_added':
      return `${actor} added ${subject} to ${target}`;
    case 'group.member_removed':
      return `${actor} removed ${subject} from ${target}`;
  }
}
