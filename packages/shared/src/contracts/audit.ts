import { z } from 'zod';
import { auditActionSchema } from '../audit.js';
import { cursorPageSchema, cursorQuerySchema } from './common.js';
import { defineEndpoint } from './define.js';

export const auditEntrySchema = z.object({
  id: z.string(),
  action: auditActionSchema,
  /** Null when the person is no longer a member (their name isn't readable) or was deleted. */
  actor: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  target: z.object({
    type: z.string(),
    id: z.string().nullable(),
    /** The target's current name (document title or group); null if it is gone. */
    label: z.string().nullable(),
  }),
  /** The person a group entry is about; null if they are no longer a member. */
  subject: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});

export type AuditEntry = z.output<typeof auditEntrySchema>;

export const auditEndpoints = {
  list: defineEndpoint({
    method: 'GET',
    path: '/audit-log',
    summary: 'Sharing and group membership changes in the workspace, newest first',
    query: cursorQuerySchema.extend({
      action: auditActionSchema.optional(),
      targetId: z.string().min(1).max(100).optional(),
    }),
    response: cursorPageSchema(auditEntrySchema),
  }),
};
