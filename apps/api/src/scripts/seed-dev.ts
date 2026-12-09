import { createDb } from '@evidence/db';
import { MIN_PASSWORD_LENGTH, ROUTES, type WorkspaceRole } from '@evidence/shared';
import { loadApiEnv } from '../env.js';
import { ensureAccessCode } from '../site-access/access-codes.js';
import { createRedisClient } from '../redis/redis.module.js';
import { createSeedAuth, ensureMember, ensureUser, ensureWorkspace } from './seed-accounts.js';

// Local test accounts so every role can be tried in the browser. Idempotent: run it again to
// restore anything you changed (see seed-accounts.ts).

const PASSWORD = process.env.DEV_SEED_PASSWORD ?? 'evidence-dev-password';
/** The site access gate's code for local use (and e2e), renewed on every run. */
const DEV_ACCESS_CODE = 'dev-access-code';

const people = {
  owner: { email: 'owner@acme.test', name: 'Olivia Owner' },
  admin: { email: 'admin@acme.test', name: 'Adam Admin' },
  editor: { email: 'editor@acme.test', name: 'Eddie Editor' },
  viewer: { email: 'viewer@acme.test', name: 'Vera Viewer' },
  globexOwner: { email: 'owner@globex.test', name: 'Gloria Globex' },
} as const;

const workspaces: {
  slug: string;
  name: string;
  owner: keyof typeof people;
  members: [keyof typeof people, Exclude<WorkspaceRole, 'owner'>][];
}[] = [
  {
    slug: 'acme-dev',
    name: 'Acme (dev)',
    owner: 'owner',
    members: [
      ['admin', 'admin'],
      ['editor', 'editor'],
      ['viewer', 'viewer'],
    ],
  },
  // A second workspace sharing one user: try the workspace switcher and tenant isolation.
  {
    slug: 'globex-dev',
    name: 'Globex (dev)',
    owner: 'globexOwner',
    members: [['editor', 'viewer']],
  },
];

async function main(): Promise<void> {
  const env = loadApiEnv();
  if (env.NODE_ENV === 'production') throw new Error('The dev seed never runs in production');
  if (PASSWORD.length < MIN_PASSWORD_LENGTH)
    throw new Error(`DEV_SEED_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters`);

  const { db, pool } = createDb(env.AUTH_DATABASE_URL, { max: 2 });
  const redis = createRedisClient(env.REDIS_URL);
  const accounts = { auth: createSeedAuth(env, db, redis), authDb: db };

  try {
    const ids: Partial<Record<keyof typeof people, string>> = {};
    for (const [key, person] of Object.entries(people) as [
      keyof typeof people,
      (typeof people)[keyof typeof people],
    ][]) {
      ids[key] = await ensureUser(accounts, person, PASSWORD);
    }
    const idOf = (key: keyof typeof people) => {
      const id = ids[key];
      if (!id) throw new Error(`Missing user ${key}`);
      return id;
    };

    for (const workspace of workspaces) {
      const tenantId = await ensureWorkspace(accounts, workspace, idOf(workspace.owner));
      for (const [person, role] of workspace.members) {
        await ensureMember(accounts, tenantId, idOf(person), role);
      }
    }

    await ensureAccessCode(db, { label: 'dev', code: DEV_ACCESS_CODE, days: 365 });

    console.log(`\nSite access code (when SITE_ACCESS_ENABLED): ${DEV_ACCESS_CODE}`);
    console.log(
      `\nDev seed ready. Sign in at ${env.BETTER_AUTH_URL}${ROUTES.LOGIN} with password:`,
      PASSWORD,
    );
    console.table([
      { email: people.owner.email, 'Acme (dev)': 'owner', 'Globex (dev)': '' },
      { email: people.admin.email, 'Acme (dev)': 'admin', 'Globex (dev)': '' },
      { email: people.editor.email, 'Acme (dev)': 'editor', 'Globex (dev)': 'viewer' },
      { email: people.viewer.email, 'Acme (dev)': 'viewer', 'Globex (dev)': '' },
      { email: people.globexOwner.email, 'Acme (dev)': '', 'Globex (dev)': 'owner' },
    ]);
  } finally {
    await pool.end();
    redis.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
