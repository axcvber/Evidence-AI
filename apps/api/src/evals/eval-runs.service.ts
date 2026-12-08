import type { ModelRegistry } from '@evidence/ai';
import { evalCases, evalResults, evalRuns, evalSets } from '@evidence/db';
import { storedRunConfigSchema } from '@evidence/evals';
import type { EvalResult, EvalRun, EvalRunConfig, RunEvalJob } from '@evidence/shared';
import {
  evalCaseScoresSchema,
  evalRetrievedSchema,
  evalRunIndexSchema,
  evalRunMetricsSchema,
  RUN_EVAL_JOB,
} from '@evidence/shared';
import { Inject, Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { and, asc, desc, eq, gt, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { decodeCursor, toPage } from '../common/cursor.js';
import type { Actor } from '../documents/actor.js';
import { EVAL_RUNS } from '../queue/queue.module.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import { ModelNotAvailableError } from '../workspace-settings/workspace-settings.errors.js';
import {
  MODEL_REGISTRY,
  WorkspaceSettingsService,
} from '../workspace-settings/workspace-settings.service.js';
import { EvalRunNotFoundError, EvalSetNotFoundError } from './eval.errors.js';

const runColumns = {
  id: evalRuns.id,
  evalSetId: evalRuns.evalSetId,
  evalSetName: evalSets.name,
  status: evalRuns.status,
  config: evalRuns.config,
  metrics: evalRuns.metrics,
  caseCount: evalRuns.caseCount,
  costUsd: evalRuns.costUsd,
  error: evalRuns.error,
  createdAt: evalRuns.createdAt,
  startedAt: evalRuns.startedAt,
  finishedAt: evalRuns.finishedAt,
  doneCount: sql<number>`(select count(*)::int from eval_results r where r.run_id = "eval_runs"."id")`,
};

interface RunRow {
  id: string;
  evalSetId: string;
  evalSetName: string;
  status: EvalRun['status'];
  config: Record<string, unknown>;
  metrics: Record<string, unknown> | null;
  caseCount: number;
  costUsd: string;
  error: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  doneCount: number;
}

const iso = (date: Date | null) => (date ? date.toISOString() : null);
const indexOf = z.object({ index: evalRunIndexSchema.optional() });

function toRun(row: RunRow): EvalRun {
  return {
    id: row.id,
    evalSetId: row.evalSetId,
    evalSetName: row.evalSetName,
    status: row.status,
    config: storedRunConfigSchema.parse(row.config),
    index: indexOf.parse(row.config).index ?? null,
    metrics: row.metrics ? evalRunMetricsSchema.parse(row.metrics) : null,
    caseCount: row.caseCount,
    doneCount: row.doneCount,
    costUsd: Number(row.costUsd),
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    startedAt: iso(row.startedAt),
    finishedAt: iso(row.finishedAt),
  };
}

/**
 * Eval runs of the active workspace. Starting one saves it as queued and hands it to the
 * worker after the request commits; the CLI (`pnpm eval`) creates runs the same way and runs
 * them in-process.
 */
@Injectable()
export class EvalRunsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly settings: WorkspaceSettingsService,
    @Inject(MODEL_REGISTRY) private readonly registry: ModelRegistry,
    @Inject(EVAL_RUNS) private readonly queue: Queue | null,
  ) {}

  /** Saves a queued run with its config resolved (the model defaults to the workspace's). */
  async createRun(actor: Actor, evalSetId: string, config: EvalRunConfig): Promise<EvalRun> {
    const tx = this.tenantDb.tx;
    const [set] = await tx
      .select({ id: evalSets.id })
      .from(evalSets)
      .where(eq(evalSets.id, evalSetId));
    if (!set) throw new EvalSetNotFoundError();
    const model = config.model ?? (await this.settings.chatModel(actor.tenantId));
    if (!this.registry.isAvailable(model)) throw new ModelNotAvailableError();
    if (config.answer && !this.registry.isAvailable(config.judgeModel)) {
      throw new ModelNotAvailableError();
    }
    const caseCount = await tx.$count(
      evalCases,
      and(
        eq(evalCases.evalSetId, evalSetId),
        config.smokeOnly ? eq(evalCases.smoke, true) : undefined,
      ),
    );
    const [run] = await tx
      .insert(evalRuns)
      .values({
        tenantId: actor.tenantId,
        evalSetId,
        config: { ...config, model },
        caseCount,
        createdBy: actor.userId,
      })
      .returning({ id: evalRuns.id });
    if (!run) throw new Error('Eval run insert returned nothing');
    return this.getRun(run.id);
  }

  /** Creates the run and queues it for the worker once the request has committed. */
  async startRun(actor: Actor, evalSetId: string, config: EvalRunConfig): Promise<EvalRun> {
    const run = await this.createRun(actor, evalSetId, config);
    const queue = this.queue;
    if (queue) {
      const job: RunEvalJob = {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        runId: run.id,
      };
      this.tenantDb.afterCommit(() => queue.add(RUN_EVAL_JOB, job, { jobId: run.id }));
    }
    return run;
  }

  async listRuns(query: {
    limit: number;
    cursor?: string | undefined;
    evalSetId?: string | undefined;
  }): Promise<{ items: EvalRun[]; nextCursor: string | null }> {
    const [createdAt, id] = query.cursor ? decodeCursor(query.cursor, 2) : [];
    const rows = await this.tenantDb.tx
      .select(runColumns)
      .from(evalRuns)
      .innerJoin(evalSets, eq(evalSets.id, evalRuns.evalSetId))
      .where(
        and(
          query.evalSetId ? eq(evalRuns.evalSetId, query.evalSetId) : undefined,
          createdAt && id
            ? or(
                lt(evalRuns.createdAt, new Date(createdAt)),
                and(eq(evalRuns.createdAt, new Date(createdAt)), lt(evalRuns.id, id)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(evalRuns.createdAt), desc(evalRuns.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit, (row) => [row.createdAt.toISOString(), row.id]);
    return { items: page.items.map(toRun), nextCursor: page.nextCursor };
  }

  async getRun(evalRunId: string): Promise<EvalRun> {
    const [row] = await this.tenantDb.tx
      .select(runColumns)
      .from(evalRuns)
      .innerJoin(evalSets, eq(evalSets.id, evalRuns.evalSetId))
      .where(eq(evalRuns.id, evalRunId));
    if (!row) throw new EvalRunNotFoundError();
    return toRun(row);
  }

  async listResults(
    evalRunId: string,
    query: { limit: number; cursor?: string | undefined; type?: string | undefined },
  ): Promise<{ items: EvalResult[]; nextCursor: string | null }> {
    await this.getRun(evalRunId);
    const after = query.cursor ? decodeCursor(query.cursor, 1)[0] : undefined;
    const rows = await this.tenantDb.tx
      .select({
        caseId: evalCases.id,
        position: evalCases.position,
        type: evalCases.type,
        question: evalCases.question,
        answer: evalResults.answer,
        answerStatus: evalResults.answerStatus,
        scores: evalResults.scores,
        retrieved: evalResults.retrieved,
        citations: evalResults.citations,
        judge: evalResults.judge,
        latencyMs: evalResults.latencyMs,
        costUsd: evalResults.costUsd,
        error: evalResults.error,
      })
      .from(evalResults)
      .innerJoin(evalCases, eq(evalCases.id, evalResults.caseId))
      .where(
        and(
          eq(evalResults.runId, evalRunId),
          query.type ? sql`${evalCases.type} = ${query.type}` : undefined,
          after !== undefined && /^\d+$/.test(after)
            ? gt(evalCases.position, Number(after))
            : undefined,
        ),
      )
      .orderBy(asc(evalCases.position))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit, (row) => [String(row.position)]);
    return {
      items: page.items.map((row) => ({
        caseId: row.caseId,
        position: row.position,
        type: row.type,
        question: row.question,
        answer: row.answer,
        answerStatus: row.answerStatus,
        scores: evalCaseScoresSchema.parse(row.scores),
        retrieved: z.array(evalRetrievedSchema).parse(row.retrieved),
        citations: z
          .array(z.object({ n: z.number().int(), verdict: z.string() }))
          .parse(row.citations),
        judgeReason:
          z.object({ correctness: z.string() }).nullable().parse(row.judge)?.correctness ?? null,
        latencyMs: row.latencyMs,
        costUsd: Number(row.costUsd),
        error: row.error,
      })),
      nextCursor: page.nextCursor,
    };
  }
}
