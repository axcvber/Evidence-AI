import type { EvalEvidence } from '@evidence/shared';

// A retrieved passage is relevant to an evidence item when it is from the same document and
// contains the item's quote. Chunks are cut by size and overlap, so a quote can straddle two
// chunks: a chunk that holds the quote's first or last EDGE_CHARS characters counts too.

/** How much of a split quote one chunk must hold to count. */
export const EDGE_CHARS = 40;

export const normalise = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

export interface PassageRef {
  documentTitle: string;
  text: string;
}

/** Whether the passage holds (part of) the evidence's quote. */
export function matchesEvidence(passage: PassageRef, evidence: EvalEvidence): boolean {
  if (passage.documentTitle !== evidence.document) return false;
  const text = normalise(passage.text);
  const quote = normalise(evidence.quote);
  if (text.includes(quote)) return true;
  if (quote.length <= EDGE_CHARS) return false;
  return text.includes(quote.slice(0, EDGE_CHARS)) || text.includes(quote.slice(-EDGE_CHARS));
}

/** For each passage, in order, the indexes of the evidence items it matches. */
export function evidenceMatches(
  passages: readonly PassageRef[],
  evidence: readonly EvalEvidence[],
): number[][] {
  return passages.map((passage) =>
    evidence.flatMap((item, index) => (matchesEvidence(passage, item) ? [index] : [])),
  );
}
