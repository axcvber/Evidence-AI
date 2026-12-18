import { z } from 'zod';
import { Capability, capabilities } from '../capabilities.js';
import { defineEndpoint } from './define.js';

const capabilityIds = Object.keys(capabilities) as [Capability, ...Capability[]];

// "Try it" on the Access page: the API applies the capability's minimum role to the caller, the
// same check as the @Roles on the real endpoints (both read the shared capability list), and does
// nothing else. Allowed: 200; not allowed: 403 INSUFFICIENT_ROLE, like the real endpoint.
export const accessCheckEndpoints = {
  check: defineEndpoint({
    method: 'GET',
    path: '/access/capabilities/:capability',
    summary: "Whether the caller's role passes a capability's role check (performs nothing)",
    params: z.object({ capability: z.enum(capabilityIds) }),
    response: z.object({ capability: z.enum(capabilityIds), allowed: z.literal(true) }),
  }),
};
