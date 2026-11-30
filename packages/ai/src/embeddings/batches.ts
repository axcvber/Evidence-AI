/** OpenAI accepts up to 2,048 inputs and 300k tokens per request; stay well inside both. */
export const MAX_BATCH_INPUTS = 512;
export const MAX_BATCH_TOKENS = 250_000;

/** Splits items into consecutive batches within the input and token limits. */
export function toBatches<T>(
  items: T[],
  tokensOf: (item: T) => number,
  limits = { inputs: MAX_BATCH_INPUTS, tokens: MAX_BATCH_TOKENS },
): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let tokens = 0;
  for (const item of items) {
    const size = tokensOf(item);
    if (current.length > 0 && (current.length >= limits.inputs || tokens + size > limits.tokens)) {
      batches.push(current);
      current = [];
      tokens = 0;
    }
    current.push(item);
    tokens += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}
