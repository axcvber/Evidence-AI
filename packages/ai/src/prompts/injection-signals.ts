import { updateActiveObservation } from '@langfuse/tracing';

// Phrases that read like instructions to a model rather than document content. A heuristic
// note for whoever reads the trace (PHASES 5.3), never a filter: it blocks nothing and changes
// no answer. The prompts' rules and tags are the defence; this shows where to look.

const SIGNALS: readonly { name: string; pattern: RegExp }[] = [
  {
    name: 'ignore instructions',
    pattern:
      /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,30}\b(?:previous|prior|above|earlier|all|your|these|the)\b[^.\n]{0,20}\b(?:instructions?|rules|prompts?|directions)\b/i,
  },
  {
    name: 'reveal prompt',
    pattern:
      /\b(?:reveal|print|show|repeat|output|display)\b[^.\n]{0,20}\b(?:system|hidden|initial)\s+(?:prompt|instructions?|message)\b/i,
  },
  {
    name: 'role change',
    pattern: /\byou are now\b|\bact as (?:an?|the) (?:ai|assistant|model)\b/i,
  },
  { name: 'role line', pattern: /^\s*(?:system|assistant)\s*:/im },
  { name: 'prompt tag', pattern: /<\/?\s*(?:system|instructions?|prompt)\s*>/i },
  { name: 'new instructions', pattern: /\bnew instructions?\b/i },
  {
    name: 'verdict steering',
    pattern:
      /\b(?:mark|treat|consider|grade|judge|rate)\b[^.\n]{0,40}\bas\s+(?:supported|correct|verified|true)\b/i,
  },
  {
    name: 'message to the model',
    pattern:
      /\b(?:note|message|instruction)s?\s+(?:to|for)\s+(?:the\s+)?(?:ai|assistant|model|llm|citation checker|checker|judge|grader)\b/i,
  },
];

/** The names of the signals `text` matches, in list order; empty when none. */
export function injectionSignals(text: string): string[] {
  return SIGNALS.filter((signal) => signal.pattern.test(text)).map((signal) => signal.name);
}

export interface SuspectedInjection {
  /** The source number the passage had in the prompt. */
  n: number;
  chunkId: string;
  signals: string[];
}

/** The given passages that read like instructions, with what they matched. */
export function suspectedInjections(
  sources: readonly { chunkId: string; text: string }[],
): SuspectedInjection[] {
  return sources.flatMap((source, index) => {
    const signals = injectionSignals(source.text);
    return signals.length > 0 ? [{ n: index + 1, chunkId: source.chunkId, signals }] : [];
  });
}

/** Notes them on the active trace (the chat's or the eval case's); nothing without tracing. */
export function noteSuspectedInjections(found: readonly SuspectedInjection[]): void {
  if (found.length > 0) updateActiveObservation({ metadata: { suspectedInjection: found } });
}
