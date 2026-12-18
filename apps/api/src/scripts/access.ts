import { parseArgs } from 'node:util';
import { createDb } from '@evidence/db';
import { SITE_ACCESS_DEFAULT_DAYS } from '@evidence/shared';
import { loadApiEnv } from '../env.js';
import {
  addAccessCode,
  listAccessCodes,
  pruneAccessCodes,
  revokeAccessCode,
} from '../site-access/access-codes.js';

// Codes for the site access gate (PHASES 5.1), managed from the command line:
//   pnpm access:add --label acme [--days 30]   prints a new code (shown once, never stored)
//   pnpm access:list                           labels, dates and status; never the codes
//   pnpm access:revoke acme                    stops the code within a minute
//   pnpm access:prune                          deletes revoked and expired codes (active ones stay)
// In a deployed container: node dist/scripts/access.js add --label acme

const USAGE =
  'access add --label <label> [--days N] | access list | access revoke <label> | access prune';

const day = (date: Date) => date.toISOString().slice(0, 16).replace('T', ' ');

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { label: { type: 'string' }, days: { type: 'string' } },
  });
  const [command, argument] = positionals;
  const env = loadApiEnv();
  const { db, pool } = createDb(env.AUTH_DATABASE_URL, { max: 1 });
  try {
    if (command === 'add') {
      if (!values.label) throw new Error(`Usage: ${USAGE}`);
      const days = values.days === undefined ? SITE_ACCESS_DEFAULT_DAYS : Number(values.days);
      const { code, expiresAt } = await addAccessCode(db, { label: values.label, days });
      console.log(`\nAccess code for "${values.label}" (valid until ${day(expiresAt)} UTC):\n`);
      console.log(`  ${code}\n`);
      console.log('It is shown only now. Revoke it with: pnpm access:revoke', values.label);
    } else if (command === 'list') {
      const codes = await listAccessCodes(db);
      if (codes.length === 0) console.log('No access codes yet.');
      else
        console.table(
          codes.map((c) => ({
            label: c.label,
            status: c.status,
            created: day(c.createdAt),
            expires: day(c.expiresAt),
          })),
        );
    } else if (command === 'revoke') {
      const label = argument ?? values.label;
      if (!label) throw new Error(`Usage: ${USAGE}`);
      if (!(await revokeAccessCode(db, label))) {
        throw new Error(`No active or expired code labelled "${label}" to revoke`);
      }
      console.log(`Revoked "${label}": it stops working within a minute.`);
    } else if (command === 'prune') {
      const deleted = await pruneAccessCodes(db);
      console.log(
        deleted.length === 0
          ? 'No revoked or expired codes to delete.'
          : `Deleted ${String(deleted.length)} revoked or expired code(s): ${deleted.join(', ')}`,
      );
    } else {
      throw new Error(`Usage: ${USAGE}`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
