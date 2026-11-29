import { collections } from '@evidence/db';
import type { Collection } from '@evidence/shared';
import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { decodeCursor, toPage } from '../common/cursor.js';
import { PG_UNIQUE_VIOLATION, pgErrorCode } from '../common/pg-error.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import { CollectionNameTakenError, CollectionNotFoundError } from './document.errors.js';

const collectionColumns = {
  id: collections.id,
  name: collections.name,
  description: collections.description,
  createdAt: collections.createdAt,
};

type CollectionRow = Omit<Collection, 'createdAt'> & { createdAt: Date };

const toCollection = (row: CollectionRow): Collection => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
});

/** Collections of the active workspace (RLS scopes every query to it). */
@Injectable()
export class CollectionsService {
  constructor(private readonly tenantDb: TenantDb) {}

  async list(
    limit: number,
    cursor?: string,
  ): Promise<{ items: Collection[]; nextCursor: string | null }> {
    const after = cursor ? decodeCursor(cursor, 2) : undefined;
    const rows = await this.tenantDb.tx
      .select(collectionColumns)
      .from(collections)
      .where(
        after
          ? sql`(${collections.name}, ${collections.id}) > (${after[0]}, ${after[1]}::uuid)`
          : undefined,
      )
      .orderBy(asc(collections.name), asc(collections.id))
      .limit(limit + 1);
    const page = toPage(rows, limit, (row) => [row.name, row.id]);
    return { items: page.items.map(toCollection), nextCursor: page.nextCursor };
  }

  async create(
    tenantId: string,
    userId: string,
    input: { name: string; description?: string | undefined },
  ): Promise<Collection> {
    try {
      const [row] = await this.tenantDb.tx
        .insert(collections)
        .values({
          tenantId,
          name: input.name,
          description: input.description ?? null,
          createdBy: userId,
        })
        .returning(collectionColumns);
      if (!row) throw new CollectionNotFoundError();
      return toCollection(row);
    } catch (error) {
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) throw new CollectionNameTakenError();
      throw error;
    }
  }

  /** Throws unless the collection exists in the active workspace. */
  async assertExists(tenantId: string, collectionId: string): Promise<void> {
    const [row] = await this.tenantDb.tx
      .select({ id: collections.id })
      .from(collections)
      .where(and(eq(collections.tenantId, tenantId), eq(collections.id, collectionId)));
    if (!row) throw new CollectionNotFoundError();
  }
}
