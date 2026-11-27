import type { SessionData } from '@evidence/shared';
import { randomUUID } from 'node:crypto';
import { Server } from 'node:http';
import request from 'supertest';
import { MemoryEmailSender } from './memory-email-sender.js';
import { TEST_WEB_ORIGIN } from './env.js';

export const TEST_PASSWORD = 'correct horse battery staple';

export type Agent = ReturnType<typeof request.agent>;

/** A random client IP, so each simulated browser gets its own auth rate-limit budget. */
export function randomClientIp(): string {
  const octet = () => Math.floor(Math.random() * 250) + 1;
  return `10.${octet()}.${octet()}.${octet()}`;
}

/** A cookie-keeping client that sends the web origin, like a browser behind the Next proxy. */
export function browser(server: Server): Agent {
  return request
    .agent(server)
    .set('Origin', TEST_WEB_ORIGIN)
    .set('X-Forwarded-For', randomClientIp());
}

export function uniqueEmail(label: string): string {
  return `${label}-${randomUUID().slice(0, 8)}@example.test`;
}

export function uniqueSlug(label: string): string {
  return `${label}-${randomUUID().slice(0, 8)}`;
}

/** Signs up, follows the verification link from the email, and returns a signed-in agent. */
export async function signUpVerified(
  server: Server,
  emails: MemoryEmailSender,
  email: string,
  name = 'Test User',
): Promise<Agent> {
  const agent = browser(server);
  await agent
    .post('/api/auth/sign-up/email')
    .send({ name, email, password: TEST_PASSWORD })
    .expect(200);

  // autoSignInAfterVerification: following the link sets the session cookie.
  await agent.get(emails.lastLinkTo(email)).expect((res) => {
    if (res.status >= 400) throw new Error(`Verification failed: ${res.status} ${res.text}`);
  });
  return agent;
}

/** A fresh browser signed in with email and password. */
export async function signIn(
  server: Server,
  email: string,
  password = TEST_PASSWORD,
): Promise<Agent> {
  const agent = browser(server);
  await agent.post('/api/auth/sign-in/email').send({ email, password }).expect(200);
  return agent;
}

export async function createWorkspace(agent: Agent, name: string, slug: string): Promise<string> {
  const res = await agent.post('/api/auth/organization/create').send({ name, slug }).expect(200);
  return (res.body as { id: string }).id;
}

type Getter = (path: string) => request.Test;
/** An agent with its cookies, or a getter that sets the cookie on each request itself. */
type Client = Agent | Getter;

function getter(client: Client): Getter {
  return typeof client === 'function' ? client : (path) => client.get(path);
}

/**
 * Better Auth's get-session as the browser and Next.js call it: the same SessionData AuthGuard
 * reads (customSession, see apps/api/src/auth/session/session-data.ts), or null when signed out.
 */
export async function getSession(client: Client): Promise<SessionData | null> {
  const res = await getter(client)('/api/auth/get-session').expect(200);
  return res.body as SessionData | null;
}

/** Signed in: get-session answers with the session. */
export async function expectSignedIn(client: Client): Promise<SessionData> {
  const session = await getSession(client);
  if (!session) throw new Error('Expected a session');
  return session;
}

/** Signed out: get-session answers null and AuthGuard refuses a protected route with 401. */
export async function expectSignedOut(client: Client): Promise<void> {
  if ((await getSession(client)) !== null) throw new Error('Expected no session');
  await getter(client)('/api/groups').expect(401);
}

/**
 * The user gets no access to the active workspace: get-session reports none, and a tenant
 * route fails closed. Used for stale, tampered or revoked memberships.
 */
export async function expectNoWorkspaceAccess(get: Getter): Promise<void> {
  const session = await expectSignedIn(get);
  if (session.activeWorkspace !== null) throw new Error('Expected no active workspace');
  const res = await get('/api/dev-mocks/documents').expect(403);
  if ((res.body as { code?: string }).code !== 'NO_ACTIVE_WORKSPACE') {
    throw new Error(`Expected NO_ACTIVE_WORKSPACE, got ${JSON.stringify(res.body)}`);
  }
}

export interface JoinedMember {
  agent: Agent;
  email: string;
  userId: string;
}

/** Invites a new user with `role`, signs them up and accepts; their active workspace is it. */
export async function inviteAndJoin(
  server: Server,
  emails: MemoryEmailSender,
  inviter: Agent,
  role: string,
): Promise<JoinedMember> {
  const email = uniqueEmail(role);
  await inviter.post('/api/auth/organization/invite-member').send({ email, role }).expect(200);
  const invitationId = emails.lastLinkTo(email).split('/').at(-1);
  const agent = await signUpVerified(server, emails, email, `${role} member`);
  const accepted = await agent
    .post('/api/auth/organization/accept-invitation')
    .send({ invitationId })
    .expect(200);
  const { member } = accepted.body as { member: { organizationId: string; userId: string } };
  await agent
    .post('/api/auth/organization/set-active')
    .send({ organizationId: member.organizationId })
    .expect(200);
  return { agent, email, userId: member.userId };
}
