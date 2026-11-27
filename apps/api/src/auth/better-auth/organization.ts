import type { Database } from '@evidence/db';
import { ROUTES, workspaceRoleNames } from '@evidence/shared';
import { APIError } from 'better-auth/api';
import { organization } from 'better-auth/plugins';
import { z } from 'zod';
import type { EmailSender } from '../../email/email-sender.js';
import { invitationEmail } from '../emails/auth-emails.js';
import { assertCanCancelInvitation } from '../rules/workspace-rules.js';
import { accessControl, workspaceRoles } from './access-control.js';

const INVITATION_TTL_SECONDS = 7 * 24 * 60 * 60;

// Same rules as the tenants table checks, reported as a 400 instead of a database error.
const workspaceInput = z.object({
  name: z.string().trim().min(1).max(100),
  slug: z
    .string()
    .max(64)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens'),
});

// Better Auth also knows its built-in `member` role and comma-separated role lists. Only our
// four single roles may be stored; anything else is a 400 here instead of a database error.
function assertWorkspaceRole(role: string): void {
  if (!(workspaceRoleNames as readonly string[]).includes(role)) {
    throw new APIError('BAD_REQUEST', {
      message: `Role must be one of: ${workspaceRoleNames.join(', ')}`,
    });
  }
}

interface OrganizationPluginDeps {
  db: Database;
  emailSender: EmailSender;
  baseUrl: string;
}

/** Workspaces are Better Auth organizations, stored in our tenants and memberships tables. */
export function workspaceOrganizationPlugin({ db, emailSender, baseUrl }: OrganizationPluginDeps) {
  return organization({
    ac: accessControl,
    roles: workspaceRoles,
    creatorRole: 'owner',
    invitationExpiresIn: INVITATION_TTL_SECONDS,
    cancelPendingInvitationsOnReInvite: true,
    // An invitation can only be accepted by someone who proved they own its email address.
    requireEmailVerificationOnInvitation: true,
    sendInvitationEmail: async (data) => {
      await emailSender.send(
        invitationEmail({
          to: data.email,
          inviterName: data.inviter.user.name,
          workspaceName: data.organization.name,
          role: data.role,
          url: `${baseUrl}${ROUTES.INVITE(data.id)}`,
        }),
      );
    },
    organizationHooks: {
      beforeCreateOrganization: ({ organization: input }) => {
        const result = workspaceInput.safeParse(input);
        if (!result.success) {
          throw new APIError('BAD_REQUEST', {
            message: result.error.issues.map((issue) => issue.message).join('; '),
          });
        }
        return Promise.resolve();
      },
      beforeCreateInvitation: ({ invitation }) => {
        assertWorkspaceRole(invitation.role);
        return Promise.resolve();
      },
      beforeAddMember: ({ member }) => {
        assertWorkspaceRole(member.role);
        return Promise.resolve();
      },
      beforeCancelInvitation: async ({ invitation, cancelledBy }) => {
        await assertCanCancelInvitation(db, invitation, cancelledBy.id);
      },
      beforeUpdateMemberRole: ({ newRole }) => {
        assertWorkspaceRole(newRole);
        return Promise.resolve();
      },
    },
    schema: {
      session: { fields: { activeOrganizationId: 'activeTenantId' } },
      organization: { modelName: 'tenants' },
      member: { modelName: 'memberships', fields: { organizationId: 'tenantId' } },
      invitation: { modelName: 'invitations', fields: { organizationId: 'tenantId' } },
    },
  });
}
