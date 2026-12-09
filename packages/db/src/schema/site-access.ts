import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { createdAt } from './columns.js';
import { authFullAccessPolicy } from './rls.js';

// Codes for the site access gate in front of every page and API route (PHASES 5.1). Not tenant
// data: a gate credential, so like sessions only the auth role reads it (migration 0016 revokes
// the app role's default access). The code itself is never stored, only its SHA-256.
export const siteAccessCodes = pgTable(
  'site_access_codes',
  {
    id: uuid().primaryKey().defaultRandom(),
    label: text().notNull().unique(),
    codeHash: text().notNull().unique(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  () => [authFullAccessPolicy()],
);

export type SiteAccessCode = typeof siteAccessCodes.$inferSelect;
