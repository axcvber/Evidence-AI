import type { AuditEntry } from '@evidence/shared';
import { describe, expect, it } from 'vitest';
import { describeAudit } from './describe-audit';

const entry = (overrides: Partial<AuditEntry>): AuditEntry =>
  ({
    id: '1',
    actor: { id: '00000000-0000-4000-8000-00000000000a', name: 'Adam Admin' },
    subject: null,
    createdAt: '2026-12-03T10:00:00.000Z',
    ...overrides,
  }) as AuditEntry;

describe('describeAudit', () => {
  it('describes a sharing change with the new audience', () => {
    expect(
      describeAudit(
        entry({
          action: 'document.sharing_changed',
          target: { type: 'document', id: 'd', label: 'Pay bands' },
          metadata: {
            before: [{ principal: 'workspace', label: 'Everyone in the workspace' }],
            after: [
              { principal: 'group:g', label: 'HR' },
              { principal: 'user:u', label: 'Eddie Editor' },
            ],
          },
        }),
      ),
    ).toBe('Adam Admin shared “Pay bands” with HR, Eddie Editor');
  });

  it('describes a group change with the person it is about', () => {
    expect(
      describeAudit(
        entry({
          action: 'group.member_added',
          target: { type: 'group', id: 'g', label: 'HR' },
          subject: { id: '00000000-0000-4000-8000-00000000000b', name: 'Eddie Editor' },
          metadata: { userId: '00000000-0000-4000-8000-00000000000b' },
        }),
      ),
    ).toBe('Adam Admin added Eddie Editor to HR');
  });

  it('names people who are no longer members, and deleted targets, plainly', () => {
    expect(
      describeAudit(
        entry({
          action: 'group.member_removed',
          actor: null,
          target: { type: 'group', id: 'g', label: null },
          metadata: { userId: '00000000-0000-4000-8000-00000000000b' },
        }),
      ),
    ).toBe('a former member removed a former member from a deleted item');
  });
});
