import { z } from 'zod';
import { Capability } from '../capabilities.js';
import { defineEndpoint, EndpointDefinition } from './define.js';

// Stand-ins for capabilities whose real feature lives elsewhere (Better Auth's endpoints), so
// the Access page can try every role's permissions. The API only registers them outside production,
// and each one is protected by the real @Roles for its capability. Responses are canned.

export const devMocks = {
  inviteMember: defineEndpoint({
    method: 'POST',
    path: '/dev-mocks/members/invite',
    summary: '[mock] Check inviting a member (sends nothing)',
    body: z.object({ email: z.email() }),
    response: z.object({ wouldInvite: z.email() }),
  }),
  createGroup: defineEndpoint({
    method: 'POST',
    path: '/dev-mocks/groups',
    summary: '[mock] Create a group',
    body: z.object({ name: z.string().trim().min(1).max(100) }),
    response: z.object({ id: z.uuid(), name: z.string() }),
    status: 201,
  }),
  deleteWorkspace: defineEndpoint({
    method: 'DELETE',
    path: '/dev-mocks/workspace',
    summary: '[mock] Delete the workspace (nothing is deleted)',
    response: z.object({ wouldDelete: z.string() }),
  }),
} satisfies Record<string, EndpointDefinition>;

export type DevMockName = keyof typeof devMocks;

/** Which capability each mock endpoint exercises (and so which minimum role it requires). */
export const devMockCapabilities: Record<DevMockName, Capability> = {
  inviteMember: 'members.invite',
  createGroup: 'groups.manage',
  deleteWorkspace: 'workspace.delete',
};
