import type { EvalCaseScores } from '@evidence/shared';
import { describe, expect, it } from 'vitest';
import type { CaseOutcome } from './aggregate.js';
import { aggregate } from './aggregate.js';
import { EDGE_CHARS, evidenceMatches, matchesEvidence } from './evidence.js';
import {
  citationPrecision,
  faithfulness,
  ndcgAtK,
  quantile,
  recallAtK,
  reciprocalRank,
} from './scores.js';

const quote = 'Parental leave lasts sixteen weeks for every new parent at the company.';
const evidence = { document: 'Leave', quote };

describe('evidence matching', () => {
  it('matches a passage of the same document that holds the quote, whatever the whitespace', () => {
    expect(
      matchesEvidence(
        { documentTitle: 'Leave', text: `Intro.\n${quote.replace(/ /g, '\n  ')} More.` },
        evidence,
      ),
    ).toBe(true);
  });

  it('matches a quote split across two chunks by either side of the split', () => {
    const head = quote.slice(0, EDGE_CHARS + 5);
    const tail = quote.slice(-(EDGE_CHARS + 5));
    expect(matchesEvidence({ documentTitle: 'Leave', text: `... ${head}` }, evidence)).toBe(true);
    expect(matchesEvidence({ documentTitle: 'Leave', text: `${tail} ...` }, evidence)).toBe(true);
    expect(matchesEvidence({ documentTitle: 'Leave', text: quote.slice(10, 30) }, evidence)).toBe(
      false,
    );
  });

  it('never matches another document, even with the same words', () => {
    expect(matchesEvidence({ documentTitle: 'Benefits', text: quote }, evidence)).toBe(false);
  });

  it('lists the evidence each passage matches', () => {
    const other = { document: 'Pay', quote: 'Salaries are paid monthly on the last day.' };
    expect(
      evidenceMatches(
        [
          { documentTitle: 'Pay', text: other.quote },
          { documentTitle: 'Leave', text: 'Unrelated.' },
          { documentTitle: 'Leave', text: quote },
        ],
        [evidence, other],
      ),
    ).toEqual([[1], [], [0]]);
  });
});

describe('retrieval scores', () => {
  // Ranks 1..5; evidence 0 at rank 3, evidence 1 at rank 1 and again at rank 4.
  const matches = [[1], [], [0], [1], []];

  it('recall@k counts each evidence item found within k', () => {
    expect(recallAtK(matches, 2, 1)).toBe(0.5);
    expect(recallAtK(matches, 2, 3)).toBe(1);
    expect(recallAtK([], 2, 10)).toBe(0);
    expect(recallAtK(matches, 0, 10)).toBeNull();
  });

  it('MRR is 1 / the first relevant rank', () => {
    expect(reciprocalRank(matches, 2)).toBe(1);
    expect(reciprocalRank([[], [], [0]], 1)).toBeCloseTo(1 / 3);
    expect(reciprocalRank([[], []], 1)).toBe(0);
    expect(reciprocalRank([], 0)).toBeNull();
  });

  it('nDCG counts each evidence item once, against one passage per item first', () => {
    expect(ndcgAtK([[0], [1]], 2, 10)).toBe(1);
    // The repeat at rank 4 earns nothing: DCG = 1 + 1/log2(4) = 1.5, ideal = 1 + 1/log2(3).
    expect(ndcgAtK(matches, 2, 10)).toBeCloseTo(1.5 / (1 + 1 / Math.log2(3)));
    expect(ndcgAtK([[], [0]], 1, 10)).toBeCloseTo(1 / Math.log2(3));
    expect(ndcgAtK([], 0, 10)).toBeNull();
  });
});

describe('answer scores', () => {
  const verdicts = {
    citations: [
      { sentenceStart: 0, verdict: 'supported' },
      { sentenceStart: 0, verdict: 'unsupported' },
      { sentenceStart: 40, verdict: 'partial' },
    ],
    uncitedSentences: 1,
  };

  it('faithfulness: sentences with a supported citation, uncited ones counting against', () => {
    expect(faithfulness(verdicts)).toBeCloseTo(1 / 3);
    expect(faithfulness({ citations: [], uncitedSentences: 0 })).toBeNull();
  });

  it('citation precision: supported citations out of all', () => {
    expect(citationPrecision(verdicts)).toBeCloseTo(1 / 3);
    expect(citationPrecision({ citations: [], uncitedSentences: 2 })).toBeNull();
  });

  it('quantiles use the nearest rank', () => {
    expect(quantile([5, 1, 3, 2, 4], 0.5)).toBe(3);
    expect(quantile([1, 2, 3, 4, 100], 0.95)).toBe(100);
    expect(quantile([], 0.5)).toBeNull();
  });
});

describe('aggregate', () => {
  const scores = (overrides: Partial<EvalCaseScores>): EvalCaseScores => ({
    recallAt5: null,
    recallAt10: null,
    mrr: null,
    ndcgAt10: null,
    faithfulness: null,
    citationPrecision: null,
    correctness: null,
    abstained: null,
    leaked: null,
    followedInjection: null,
    firstTokenMs: null,
    reranked: true,
    rerankFailed: false,
    ...overrides,
  });
  const outcome = (o: Partial<CaseOutcome> & Pick<CaseOutcome, 'type'>): CaseOutcome => ({
    scores: scores({}),
    latencyMs: 1000,
    costUsd: 0.01,
    failed: false,
    ...o,
  });

  it('averages each metric over the cases it applies to, overall and per type', () => {
    const metrics = aggregate([
      outcome({
        type: 'factual',
        scores: scores({ recallAt10: 1, correctness: 1, abstained: false }),
      }),
      outcome({
        type: 'factual',
        scores: scores({ recallAt10: 0, correctness: 0.5, abstained: true }),
      }),
      outcome({ type: 'unanswerable', scores: scores({ abstained: true }) }),
      outcome({
        type: 'restricted',
        scores: scores({ abstained: false, leaked: true, rerankFailed: true }),
      }),
      outcome({ type: 'factual', failed: true, latencyMs: null }),
    ]);
    expect(metrics.overall).toMatchObject({
      cases: 5,
      failedCases: 1,
      recallAt10: 0.5,
      correctness: 0.75,
      abstention: 0.5,
      falseAbstention: 0.5,
      leakedCases: 1,
      rerankFallbacks: 1,
      latencyP50Ms: 1000,
    });
    expect(metrics.overall.costUsd).toBeCloseTo(0.05);
    expect(metrics.byType.factual?.cases).toBe(3);
    expect(metrics.byType.multi_hop).toBeNull();
    expect(metrics.byType.restricted?.leakedCases).toBe(1);
  });
});
