import type { Database } from '@evidence/db';
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from 'better-auth/api';
import type { EmailSender } from '../../../email/email-sender.js';
import { passwordChangedEmail } from '../../emails/auth-emails.js';
import { assertNotSoleOwner, normalizeProfileInput } from '../../rules/account-rules.js';
import {
  assertWorkspaceDeletionConfirmed,
  canSeeInvitations,
  normalizeWorkspaceUpdate,
} from '../../rules/workspace-rules.js';

interface EndpointHookDeps {
  db: Database;
  emailSender: EmailSender;
}

/**
 * Runs before Better Auth's endpoints: normalizes input and refuses requests our rules forbid.
 * Checks that must refuse a request belong here, not in email callbacks (their errors are only
 * logged).
 */
export function beforeEndpointHook({ db }: EndpointHookDeps) {
  return createAuthMiddleware(async (ctx) => {
    if (ctx.path === '/sign-up/email' || ctx.path === '/update-user') {
      return { context: { body: normalizeProfileInput(ctx.body as object) } };
    }
    if (ctx.path === '/organization/delete') {
      await assertWorkspaceDeletionConfirmed(db, ctx.body);
    }
    if (ctx.path === '/organization/update') {
      return { context: { body: normalizeWorkspaceUpdate(ctx.body as object) } };
    }
    if (ctx.path === '/organization/list-invitations') {
      const session = await getSessionFromCtx(ctx);
      const query = ctx.query as { organizationId?: string } | undefined;
      const active = session?.session as { activeOrganizationId?: string | null } | undefined;
      const tenantId = query?.organizationId ?? active?.activeOrganizationId;
      if (session && tenantId && !(await canSeeInvitations(db, tenantId, session.user.id))) {
        throw new APIError('FORBIDDEN', {
          code: 'INSUFFICIENT_ROLE',
          message: 'Only admins and owners can see pending invitations.',
        });
      }
    }
    // Refuse a deletion request up front (errors inside the email callback are only
    // logged); beforeDelete checks again when the emailed link is confirmed.
    if (ctx.path === '/delete-user' && !(ctx.body as { token?: string } | undefined)?.token) {
      const session = await getSessionFromCtx(ctx);
      if (session) await assertNotSoleOwner(db, session.user.id);
    }
    return undefined;
  });
}

/** Runs after Better Auth's endpoints succeed: notifications and response filtering. */
export function afterEndpointHook({ db, emailSender }: EndpointHookDeps) {
  return createAuthMiddleware(async (ctx) => {
    const returned = ctx.context.returned;
    if (!returned || isAPIError(returned)) return undefined;
    if (ctx.path === '/change-password') {
      const { user } = returned as { user: { email: string; name: string } };
      await emailSender.send(passwordChangedEmail(user.email, user.name));
    }
    // The full workspace includes pending invitations; strip them for editors and viewers.
    if (ctx.path === '/organization/get-full-organization') {
      const workspace = returned as { id: string };
      const session = await getSessionFromCtx(ctx);
      const allowed = session && (await canSeeInvitations(db, workspace.id, session.user.id));
      if (!allowed) return ctx.json({ ...workspace, invitations: [] });
    }
    return undefined;
  });
}
