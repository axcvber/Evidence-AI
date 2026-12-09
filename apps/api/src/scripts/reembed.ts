import { embedderFromEnv } from '@evidence/ai';
import { createDb, tenants } from '@evidence/db';
import { usageLimitsFromEnv } from '@evidence/shared';
import { eq } from 'drizzle-orm';
import { loadApiEnv } from '../env.js';
import { reembedWorkspace } from './reembed/reembed-workspace.js';

// pnpm reembed --workspace <slug>
//
// Re-embeds every chunk of a workspace with the current embedding input (`passageInput` in
// packages/ai), in place. Run it after changing that input; documents keep their versions,
// chunks and sharing. Uses the API's embedder (apps/api/.env); metered as ingest.embed.

async function main(): Promise<void> {
  const at = process.argv.indexOf('--workspace');
  const slug = at >= 0 ? process.argv[at + 1] : undefined;
  if (!slug) throw new Error('Usage: pnpm reembed --workspace <slug>');

  const env = loadApiEnv();
  const embedder = embedderFromEnv(env);
  if (!embedder) throw new Error('No embedding provider is configured (OPENAI_API_KEY)');
  const app = createDb(env.DATABASE_URL, { max: 2 });
  // The app role can't look a workspace up by slug outside its tenant; the auth role can.
  const auth = createDb(env.AUTH_DATABASE_URL, { max: 1 });
  try {
    const [tenant] = await auth.db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, slug));
    if (!tenant) throw new Error(`No workspace with slug "${slug}"`);
    const outcome = await reembedWorkspace(
      {
        db: app.db,
        embedder,
        limits: usageLimitsFromEnv(env),
        onDocument: (done, total) =>
          process.stdout.write(`\r  documents ${String(done)}/${String(total)}`),
      },
      tenant.id,
    );
    process.stdout.write('\n');
    console.log(
      `${String(outcome.chunks)} chunks of ${String(outcome.documents)} documents re-embedded ` +
        `(${String(outcome.embedded)} distinct inputs) with ${embedder.model}` +
        (outcome.otherModel > 0 ? `; ${String(outcome.otherModel)} of another model left` : ''),
    );
  } finally {
    await app.pool.end();
    await auth.pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
