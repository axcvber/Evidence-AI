import type { Database } from '@evidence/db';
import { embedForTenant } from './embed-for-tenant.js';
import type { Embedder } from './embedder.js';

/**
 * Rough token count for the cost-limit estimate (the API has no tokenizer); English averages
 * about four characters per token, so three errs on the high side. The tokens the provider
 * reports are what gets recorded.
 */
const estimateTokens = (text: string) => Math.max(1, Math.ceil(text.length / 3));

/**
 * Embeds a search question for a workspace: one metered call (`search.embed`), refused when
 * the workspace has reached its monthly cost limit, and recorded in usage_events.
 */
export async function embedQuery(
  db: Database,
  embedder: Embedder,
  context: { tenantId: string; userId: string },
  text: string,
): Promise<number[]> {
  const [vector] = await embedForTenant(db, embedder, { ...context, operation: 'search.embed' }, [
    { text, tokens: estimateTokens(text) },
  ]);
  if (!vector) throw new Error('The embedding provider returned no vector');
  return vector;
}
