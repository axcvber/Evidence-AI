import { customType, timestamp } from 'drizzle-orm/pg-core';

export const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
export const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/** Postgres full-text vector. Only used for generated columns, so it is never written. */
export const tsvector = customType<{ data: string }>({
  dataType: () => 'tsvector',
});
