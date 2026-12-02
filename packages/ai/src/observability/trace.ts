import { propagateAttributes, startActiveObservation } from '@langfuse/tracing';

/**
 * Runs `fn` as one Langfuse trace named `name`: the AI calls inside it (embedding, rerank,
 * generation) appear as its children, with the tenant and user attached. Does nothing extra
 * when tracing isn't set up.
 */
export function withTrace<T>(
  name: string,
  context: { tenantId: string; userId?: string | null | undefined; input?: unknown },
  fn: () => Promise<T>,
  summarize?: (result: T) => unknown,
): Promise<T> {
  return startActiveObservation(name, async (span) => {
    span.update({ input: context.input });
    const result = await propagateAttributes(
      {
        traceName: name,
        userId: context.userId ?? undefined,
        metadata: { tenantId: context.tenantId },
      },
      fn,
    );
    span.update({ output: summarize ? summarize(result) : undefined });
    return result;
  });
}
