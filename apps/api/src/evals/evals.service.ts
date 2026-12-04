import { evalCases, evalSets, groups } from '@evidence/db';
import type { EvalCase, EvalCaseItem, EvalCaseType, EvalSet, EvalSetFile } from '@evidence/shared';
import { evalCaseTypes } from '@evidence/shared';
import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import { decodeCursor, toPage } from '../common/cursor.js';
import { PG_UNIQUE_VIOLATION, pgErrorCode } from '../common/pg-error.js';
import type { Actor } from '../documents/actor.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import { EvalSetExistsError, EvalSetNotFoundError, UnknownEvalGroupError } from './eval.errors.js';

const setColumns = {
  id: evalSets.id,
  name: evalSets.name,
  description: evalSets.description,
  createdAt: evalSets.createdAt,
  updatedAt: evalSets.updatedAt,
  // { type: count } over the set's cases, and how many are in the smoke subset. Plain SQL:
  // Drizzle leaves columns unqualified in a single-table select, so `id` would be the case's.
  typeCounts: sql<Record<string, number> | null>`(
    select jsonb_object_agg(type, n) from (
      select c.type, count(*)::int as n from eval_cases c
      where c.eval_set_id = "eval_sets"."id" group by c.type
    ) counts)`,
  smokeCount: sql<number>`(select count(*)::int from eval_cases c
    where c.eval_set_id = "eval_sets"."id" and c.smoke)`,
};

interface SetRow {
  id: string;
  name: string;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
  typeCounts: Record<string, number> | null;
  smokeCount: number;
}

function toSet(row: SetRow): EvalSet {
  const typeCounts = Object.fromEntries(
    evalCaseTypes.map((type) => [type, row.typeCounts?.[type] ?? 0]),
  ) as Record<EvalCaseType, number>;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    caseCount: Object.values(typeCounts).reduce((sum, n) => sum + n, 0),
    typeCounts,
    smokeCount: row.smokeCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

type CaseRow = typeof evalCases.$inferSelect;

function toCase(row: CaseRow): EvalCase {
  return {
    type: row.type,
    question: row.question,
    history: row.history,
    evidence: row.evidence,
    ...(row.referenceAnswer === null ? {} : { referenceAnswer: row.referenceAnswer }),
    askAs: { groups: row.askAsGroups },
    smoke: row.smoke,
  };
}

/**
 * Eval sets of the active workspace: imported from and exported to their JSON file
 * (`evalSetFileSchema`). Every query runs in the tenant transaction, so RLS limits it to the
 * workspace.
 */
@Injectable()
export class EvalsService {
  constructor(private readonly tenantDb: TenantDb) {}

  async listSets(
    limit: number,
    cursor?: string,
  ): Promise<{ items: EvalSet[]; nextCursor: string | null }> {
    const after = cursor ? decodeCursor(cursor, 1)[0] : undefined;
    const rows = await this.tenantDb.tx
      .select(setColumns)
      .from(evalSets)
      .where(after === undefined ? undefined : gt(evalSets.name, after))
      .orderBy(asc(evalSets.name))
      .limit(limit + 1);
    const page = toPage(rows, limit, (row) => [row.name]);
    return { items: page.items.map(toSet), nextCursor: page.nextCursor };
  }

  /** Creates the set and its cases in the request's transaction (all or nothing). */
  async importSet(actor: Actor, file: EvalSetFile): Promise<EvalSet> {
    await this.assertGroupsExist(file);
    const tx = this.tenantDb.tx;
    let created: { id: string } | undefined;
    try {
      [created] = await tx
        .insert(evalSets)
        .values({
          tenantId: actor.tenantId,
          name: file.name,
          description: file.description ?? null,
          createdBy: actor.userId,
        })
        .returning({ id: evalSets.id });
    } catch (error) {
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) throw new EvalSetExistsError();
      throw error;
    }
    if (!created) throw new Error('Eval set insert returned nothing');
    const setId = created.id;
    await tx.insert(evalCases).values(
      file.cases.map((c, position) => ({
        tenantId: actor.tenantId,
        evalSetId: setId,
        position,
        type: c.type,
        question: c.question,
        history: c.history,
        evidence: c.evidence,
        referenceAnswer: c.referenceAnswer ?? null,
        askAsGroups: c.askAs.groups,
        smoke: c.smoke,
      })),
    );
    return this.getSet(setId);
  }

  async exportSet(evalSetId: string): Promise<EvalSetFile> {
    const set = await this.getSet(evalSetId);
    const rows = await this.tenantDb.tx
      .select()
      .from(evalCases)
      .where(eq(evalCases.evalSetId, evalSetId))
      .orderBy(asc(evalCases.position));
    return {
      version: 1,
      name: set.name,
      ...(set.description === null ? {} : { description: set.description }),
      cases: rows.map(toCase),
    };
  }

  async listCases(
    evalSetId: string,
    query: { limit: number; cursor?: string | undefined; type?: EvalCaseType | undefined },
  ): Promise<{ items: EvalCaseItem[]; nextCursor: string | null }> {
    await this.getSet(evalSetId);
    const after = query.cursor ? decodeCursor(query.cursor, 1)[0] : undefined;
    const rows = await this.tenantDb.tx
      .select()
      .from(evalCases)
      .where(
        and(
          eq(evalCases.evalSetId, evalSetId),
          query.type ? eq(evalCases.type, query.type) : undefined,
          after !== undefined && /^\d+$/.test(after)
            ? gt(evalCases.position, Number(after))
            : undefined,
        ),
      )
      .orderBy(asc(evalCases.position))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit, (row) => [String(row.position)]);
    return {
      items: page.items.map((row) => ({ id: row.id, position: row.position, ...toCase(row) })),
      nextCursor: page.nextCursor,
    };
  }

  async deleteSet(evalSetId: string): Promise<void> {
    const deleted = await this.tenantDb.tx
      .delete(evalSets)
      .where(eq(evalSets.id, evalSetId))
      .returning({ id: evalSets.id });
    if (deleted.length === 0) throw new EvalSetNotFoundError();
  }

  /** The set with this name, if the workspace has one (for the idempotent demo seed). */
  async findSetByName(name: string): Promise<EvalSet | null> {
    const [row] = await this.tenantDb.tx
      .select(setColumns)
      .from(evalSets)
      .where(eq(evalSets.name, name));
    return row ? toSet(row) : null;
  }

  private async getSet(evalSetId: string): Promise<EvalSet> {
    const [row] = await this.tenantDb.tx
      .select(setColumns)
      .from(evalSets)
      .where(eq(evalSets.id, evalSetId));
    if (!row) throw new EvalSetNotFoundError();
    return toSet(row);
  }

  /** Cases ask as members of groups by name; each name must be a group of the workspace. */
  private async assertGroupsExist(file: EvalSetFile): Promise<void> {
    const names = [...new Set(file.cases.flatMap((c) => c.askAs.groups))];
    if (names.length === 0) return;
    const found = await this.tenantDb.tx
      .select({ name: groups.name })
      .from(groups)
      .where(inArray(groups.name, names));
    const known = new Set(found.map((row) => row.name));
    const missing = names.filter((name) => !known.has(name));
    if (missing.length > 0) throw new UnknownEvalGroupError(missing);
  }
}
