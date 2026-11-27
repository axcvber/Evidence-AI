import { z } from 'zod';
import { workspaceRoleNames } from './roles.js';

/** The workspace the session is in, present only while the user is still a member of it. */
export const activeWorkspaceSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  role: z.enum(workspaceRoleNames),
});

/**
 * The session as every caller sees it: the browser (`authClient.useSession()`), Next.js
 * Server Components (Better Auth's get-session with the visitor's cookies) and the API's
 * AuthGuard (`auth.api.getSession()`). The API builds it with Better Auth's `customSession`
 * plugin: Better Auth's own user and session, plus `activeWorkspace`, whose membership is
 * re-read on every call. It validates the result with this schema, so all three get the same
 * shape and the same answer. Use `activeWorkspace`, never the session's raw active workspace
 * id (which isn't included because it may be stale). Dates arrive as Date objects: Better
 * Auth's client revives them, and the server-side parse coerces them.
 */
export const sessionDataSchema = z.object({
  user: z.object({
    id: z.uuid(),
    name: z.string(),
    email: z.email(),
    emailVerified: z.boolean(),
    image: z.string().nullish(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  }),
  session: z.object({
    id: z.uuid(),
    userId: z.uuid(),
    token: z.string(),
    expiresAt: z.coerce.date(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
    ipAddress: z.string().nullish(),
    userAgent: z.string().nullish(),
  }),
  activeWorkspace: activeWorkspaceSchema.nullable(),
});

export type ActiveWorkspace = z.output<typeof activeWorkspaceSchema>;
export type SessionData = z.output<typeof sessionDataSchema>;
