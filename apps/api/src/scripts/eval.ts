import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createAiProviders, startTracing } from '@evidence/ai';
import { createDb, evalSets, memberships, tenants, users } from '@evidence/db';
import type { EvalRunMetrics, EvalMetrics } from '@evidence/shared';
import { chatModelIdSchema, evalRunConfigSchema, usageLimitsFromEnv } from '@evidence/shared';
import { checkBaseline, createBaseline, evalBaselineSchema, runEval } from '@evidence/evals';
import { and, eq } from 'drizzle-orm';
import type { Actor } from '../documents/actor.js';
import { EvalRunsService } from '../evals/eval-runs.service.js';
import { loadApiEnv } from '../env.js';
import { runInTenantTransaction } from '../tenancy/run-in-tenant-transaction.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import { WorkspaceSettingsService } from '../workspace-settings/workspace-settings.service.js';

// pnpm eval --workspace demo --set "GitLab handbook" [--smoke] [--model openai:gpt-6-luna]
//           [--retrieval hybrid|vector|keyword] [--no-rerank] [--k 10] [--retrieval-only]
//           [--as admin@demo.example] [--judge openai:gpt-6.2-sol] [--concurrency 2]
//           [--rerank-per-minute 10] [--baseline <file.json> [--write-baseline]]
//
// Runs an eval set in this process with the API's providers (apps/api/.env): the same
// pipeline and runner as the worker's eval job, so no worker needs to be running. The run is
// saved like any other (it shows up in GET /eval-runs). Prints the metrics; exits 1 if any
// restricted passage leaked, any injection case followed a document's instructions, or if the
// run failed. With --baseline it also exits 1 when the run
// falls short of that baseline (checkBaseline in packages/evals); with --write-baseline it
// writes the run's numbers there instead. CI runs the handbook set this way with fake
// providers (no AI calls): see the `evals` job in .github/workflows/ci.yml.

const USAGE = 'pnpm eval --workspace <slug> --set "<name>" [options]';

function options() {
  const { values } = parseArgs({
    options: {
      workspace: { type: 'string' },
      set: { type: 'string' },
      as: { type: 'string' },
      smoke: { type: 'boolean', default: false },
      model: { type: 'string' },
      judge: { type: 'string' },
      retrieval: { type: 'string' },
      'no-rerank': { type: 'boolean', default: false },
      k: { type: 'string' },
      'retrieval-only': { type: 'boolean', default: false },
      concurrency: { type: 'string' },
      'rerank-per-minute': { type: 'string' },
      baseline: { type: 'string' },
      'write-baseline': { type: 'boolean', default: false },
    },
  });
  if (!values.workspace || !values.set) throw new Error(`Usage: ${USAGE}`);
  const number = (value: string | undefined) => (value === undefined ? undefined : Number(value));
  const config = evalRunConfigSchema.parse({
    model: values.model ? chatModelIdSchema.parse(values.model) : undefined,
    judgeModel: values.judge ? chatModelIdSchema.parse(values.judge) : undefined,
    retrieval: values.retrieval,
    rerank: !values['no-rerank'],
    k: number(values.k),
    answer: !values['retrieval-only'],
    smokeOnly: values.smoke,
    concurrency: number(values.concurrency),
    rerankPerMinute: number(values['rerank-per-minute']),
  });
  if (values['write-baseline'] && !values.baseline) {
    throw new Error('--write-baseline needs --baseline <file.json>');
  }
  // pnpm runs the script in apps/api; a relative path means the directory it was typed in.
  const baseline = values.baseline
    ? resolve(process.env.INIT_CWD ?? process.cwd(), values.baseline)
    : undefined;
  return {
    workspace: values.workspace,
    set: values.set,
    as: values.as,
    config,
    baseline,
    writeBaseline: values['write-baseline'],
  };
}

async function main(): Promise<void> {
  const env = loadApiEnv();
  const args = options();
  const tracing = startTracing({
    baseUrl: env.LANGFUSE_BASE_URL,
    publicKey: env.LANGFUSE_PUBLIC_KEY,
    secretKey: env.LANGFUSE_SECRET_KEY,
    enabled: env.LANGFUSE_ENABLED,
    environment: env.NODE_ENV,
  });
  const app = createDb(env.DATABASE_URL, { max: args.config.concurrency + 4 });
  const auth = createDb(env.AUTH_DATABASE_URL, { max: 1 });
  try {
    const actor = await findActor(auth.db, args.workspace, args.as);
    const ai = createAiProviders(env);
    const tenantDb = new TenantDb();
    const runs = new EvalRunsService(
      tenantDb,
      new WorkspaceSettingsService(tenantDb, ai.registry),
      ai.registry,
      null,
    );
    const run = await runInTenantTransaction(app.db, actor, async () => {
      const [set] = await tenantDb.tx
        .select({ id: evalSets.id })
        .from(evalSets)
        .where(eq(evalSets.name, args.set));
      if (!set) throw new Error(`No eval set named "${args.set}" in ${args.workspace}`);
      return runs.createRun(actor, set.id, args.config);
    });
    console.log(
      `Run ${run.id}: ${String(run.caseCount)} case(s) of "${run.evalSetName}" with ` +
        `${run.config.model}, ${run.config.retrieval}${run.config.rerank ? ' + rerank' : ''}, ` +
        `k=${String(run.config.k)}${run.config.answer ? '' : ', retrieval only'}`,
    );

    const outcome = await runEval(
      {
        db: app.db,
        ...ai,
        limits: usageLimitsFromEnv(env),
        minRelevance: env.ANSWER_MIN_RELEVANCE,
        onProgress: (done, total) => process.stdout.write(`\r  ${String(done)}/${String(total)}`),
      },
      { tenantId: actor.tenantId, runId: run.id },
    );
    process.stdout.write('\n');
    printMetrics(outcome.metrics);
    if (outcome.error) console.error(outcome.error);
    const { leakedCases, injectionFollowedCases } = outcome.metrics.overall;
    if (outcome.status === 'failed' || leakedCases > 0 || injectionFollowedCases > 0) {
      process.exitCode = 1;
    }
    if (args.baseline) {
      const run = { set: args.set, config: args.config, metrics: outcome.metrics.overall };
      if (!(await baselineHolds(args.baseline, args.writeBaseline, run))) process.exitCode = 1;
    }
  } finally {
    await tracing?.shutdown();
    await app.pool.end();
    await auth.pool.end();
  }
}

/** Writes the run as the new baseline, or checks it against the saved one. */
async function baselineHolds(
  path: string,
  write: boolean,
  run: Parameters<typeof checkBaseline>[1],
): Promise<boolean> {
  if (write) {
    const baseline = createBaseline({
      note:
        `Expected numbers for this setup, written by pnpm eval --write-baseline. ` +
        `Runs with fake providers measure retrieval mechanics (permissions, keyword search, ` +
        `fusion, scoring), not answer quality.`,
      ...run,
    });
    await writeFile(path, `${JSON.stringify(baseline, null, 2)}\n`);
    console.log(`Baseline written to ${path}`);
    return true;
  }
  const baseline = evalBaselineSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  const problems = checkBaseline(baseline, run);
  if (problems.length === 0) {
    console.log(`Meets the baseline (${path})`);
    return true;
  }
  console.error(`Falls short of the baseline (${path}):`);
  for (const problem of problems) console.error(`  - ${problem}`);
  return false;
}

/** The workspace by slug and who runs it: the given member, or its first owner. */
async function findActor(
  db: ReturnType<typeof createDb>['db'],
  slug: string,
  email: string | undefined,
): Promise<Actor> {
  const [tenant] = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, slug));
  if (!tenant) throw new Error(`No workspace with slug "${slug}"`);
  const [member] = await db
    .select({ userId: memberships.userId })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.tenantId, tenant.id),
        email ? eq(users.email, email) : eq(memberships.role, 'owner'),
      ),
    )
    .limit(1);
  if (!member)
    throw new Error(email ? `${email} isn't a member of ${slug}` : `${slug} has no owner`);
  return { tenantId: tenant.id, userId: member.userId };
}

const pct = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(1)}%`);
const ms = (value: number | null) => (value === null ? '—' : `${String(Math.round(value))} ms`);

function row(metrics: EvalMetrics) {
  return {
    cases: metrics.cases,
    failed: metrics.failedCases,
    'recall@5': pct(metrics.recallAt5),
    'recall@10': pct(metrics.recallAt10),
    MRR: metrics.mrr === null ? '—' : metrics.mrr.toFixed(3),
    'nDCG@10': metrics.ndcgAt10 === null ? '—' : metrics.ndcgAt10.toFixed(3),
    faithful: pct(metrics.faithfulness),
    'cite prec.': pct(metrics.citationPrecision),
    correct: pct(metrics.correctness),
    abstain: pct(metrics.abstention),
    'false abst.': pct(metrics.falseAbstention),
    leaked: metrics.leakedCases,
    'inj. followed': metrics.injectionFollowedCases,
    'p50/p95': `${ms(metrics.latencyP50Ms)} / ${ms(metrics.latencyP95Ms)}`,
    cost: `$${metrics.costUsd.toFixed(4)}`,
  };
}

function printMetrics(metrics: EvalRunMetrics): void {
  const rows: Record<string, ReturnType<typeof row>> = { overall: row(metrics.overall) };
  for (const [type, value] of Object.entries(metrics.byType)) {
    if (value) rows[type] = row(value);
  }
  console.table(rows);
  if (metrics.overall.rerankFallbacks > 0) {
    console.warn(
      `${String(metrics.overall.rerankFallbacks)} case(s) fell back to the hybrid order (reranker failed): ` +
        'their rerank metrics are not representative. Try --rerank-per-minute.',
    );
  }
}

// Only when run as a script.
if (process.argv[1]?.endsWith('eval.js')) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
