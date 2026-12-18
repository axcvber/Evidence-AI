import { type Database, siteAccessCodes } from '@evidence/db';
import { generateAccessCode, hashAccessCode, SITE_ACCESS_MAX_DAYS } from '@evidence/shared';
import { and, asc, eq, gt, isNotNull, isNull, like, lte, or, sql } from 'drizzle-orm';

// The codes of the site access gate, read and written as evidence_auth (the only role with
// access to the table). Used by the API's gate, the `access:*` CLI and the dev seed.

const DAY_MS = 24 * 60 * 60 * 1000;

export type AccessCodeStatus = 'active' | 'expired' | 'revoked';

export interface AccessCodeSummary {
  label: string;
  createdAt: Date;
  expiresAt: Date;
  status: AccessCodeStatus;
}

export class AccessCodeLabelTakenError extends Error {
  constructor(label: string) {
    super(`A code labelled "${label}" already exists; choose another label`);
  }
}

function expiryAfter(days: number): Date {
  if (!Number.isInteger(days) || days < 1 || days > SITE_ACCESS_MAX_DAYS) {
    throw new Error(`Days must be a whole number from 1 to ${String(SITE_ACCESS_MAX_DAYS)}`);
  }
  return new Date(Date.now() + days * DAY_MS);
}

/** Creates a code and returns it: the only time it is shown, since only its hash is stored. */
export async function addAccessCode(
  db: Database,
  input: { label: string; days: number },
): Promise<{ code: string; expiresAt: Date }> {
  const label = input.label.trim();
  if (!label) throw new Error('A label is required');
  const code = generateAccessCode();
  const expiresAt = expiryAfter(input.days);
  const rows = await db
    .insert(siteAccessCodes)
    .values({ label, codeHash: await hashAccessCode(code), expiresAt })
    .onConflictDoNothing({ target: siteAccessCodes.label })
    .returning({ id: siteAccessCodes.id });
  if (rows.length === 0) throw new AccessCodeLabelTakenError(label);
  return { code, expiresAt };
}

/** Creates or renews a code with a known value (the dev seed's `dev-access-code`). */
export async function ensureAccessCode(
  db: Database,
  input: { label: string; code: string; days: number },
): Promise<void> {
  const values = {
    label: input.label,
    codeHash: await hashAccessCode(input.code),
    expiresAt: expiryAfter(input.days),
    revokedAt: null,
  };
  await db
    .insert(siteAccessCodes)
    .values(values)
    .onConflictDoUpdate({ target: siteAccessCodes.label, set: values });
}

export async function listAccessCodes(db: Database): Promise<AccessCodeSummary[]> {
  const rows = await db.select().from(siteAccessCodes).orderBy(asc(siteAccessCodes.createdAt));
  const now = Date.now();
  return rows.map((row) => ({
    label: row.label,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    status: row.revokedAt ? 'revoked' : row.expiresAt.getTime() <= now ? 'expired' : 'active',
  }));
}

/** Revokes the code with this label; false when there is none or it was already revoked. */
export async function revokeAccessCode(db: Database, label: string): Promise<boolean> {
  const rows = await db
    .update(siteAccessCodes)
    .set({ revokedAt: new Date() })
    .where(and(eq(siteAccessCodes.label, label), isNull(siteAccessCodes.revokedAt)))
    .returning({ id: siteAccessCodes.id });
  return rows.length > 0;
}

const active = and(isNull(siteAccessCodes.revokedAt), gt(siteAccessCodes.expiresAt, sql`now()`));

/**
 * Deletes revoked and expired codes (they no longer open anything) and returns their labels;
 * active codes stay. `labelPrefix` narrows it to some labels (tests share the database).
 */
export async function pruneAccessCodes(db: Database, labelPrefix?: string): Promise<string[]> {
  const inactive = or(
    isNotNull(siteAccessCodes.revokedAt),
    lte(siteAccessCodes.expiresAt, sql`now()`),
  );
  const rows = await db
    .delete(siteAccessCodes)
    .where(
      labelPrefix === undefined
        ? inactive
        : and(inactive, like(siteAccessCodes.label, `${labelPrefix.replace(/[\\%_]/g, '\\$&')}%`)),
    )
    .returning({ label: siteAccessCodes.label });
  return rows.map((row) => row.label).sort();
}

/** The active code with this value, if any. */
export async function findActiveCode(
  db: Database,
  code: string,
): Promise<{ id: string; expiresAt: Date } | undefined> {
  const [row] = await db
    .select({ id: siteAccessCodes.id, expiresAt: siteAccessCodes.expiresAt })
    .from(siteAccessCodes)
    .where(and(eq(siteAccessCodes.codeHash, await hashAccessCode(code)), active));
  return row;
}

/** Whether the code with this id is neither revoked nor expired. */
export async function isAccessCodeActive(db: Database, id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: siteAccessCodes.id })
    .from(siteAccessCodes)
    .where(and(eq(siteAccessCodes.id, id), active));
  return row !== undefined;
}
