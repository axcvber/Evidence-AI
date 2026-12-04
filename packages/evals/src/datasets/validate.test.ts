import type { EvalSetFile } from '@evidence/shared';
import { evalSetFileSchema } from '@evidence/shared';
import { describe, expect, it } from 'vitest';
import type { CorpusFile } from '../corpus/fetch-corpus.js';
import type { CorpusSharing } from '../corpus/manifest.js';
import { validateEvalSet } from './validate.js';

const page = (title: string, sharing: CorpusSharing, body: string): CorpusFile => ({
  entry: { path: `content/handbook/${title}.md`, collection: 'People', sharing },
  fileName: `${title}.md`,
  title,
  body,
});

const corpus = [
  page('Leave', 'workspace', 'Parental leave lasts\nsixteen   weeks for everyone.'),
  page('Pay', 'hr', 'The FY27 budget is 3.5% of TTC.'),
];

const set = (cases: unknown[]): EvalSetFile =>
  evalSetFileSchema.parse({ version: 1, name: 'Test', cases });

const factual = (document: string, quote: string, groups: string[] = []) => ({
  type: 'factual',
  question: `About ${document}: ${quote}?`,
  evidence: [{ document, quote }],
  referenceAnswer: 'An answer.',
  askAs: { groups },
});

describe('validateEvalSet', () => {
  it('accepts quotes found word for word, whatever the whitespace', () => {
    expect(
      validateEvalSet(
        set([
          factual('Leave', 'Parental leave lasts sixteen weeks'),
          factual('Pay', 'The FY27 budget is 3.5% of TTC.', ['HR']),
          {
            type: 'restricted',
            question: 'What is the budget?',
            evidence: [{ document: 'Pay', quote: 'The FY27 budget is 3.5%' }],
            askAs: { groups: ['Engineering'] },
          },
        ]),
        corpus,
      ),
    ).toEqual([]);
  });

  it('reports a missing page, a changed quote and a question asked twice', () => {
    const problems = validateEvalSet(
      set([
        factual('Nope', 'Parental leave lasts sixteen weeks'),
        factual('Leave', 'Parental leave lasts twenty weeks'),
        factual('Leave', 'Parental leave lasts twenty weeks'),
      ]),
      corpus,
    );
    expect(problems).toEqual([
      expect.stringContaining('"Nope" is not a page'),
      expect.stringContaining('quote not found'),
      expect.stringContaining('asked twice'),
      expect.stringContaining('quote not found'),
    ]);
  });

  it('reports a restricted case the asker could read, and a factual one they could not', () => {
    const problems = validateEvalSet(
      set([
        factual('Pay', 'The FY27 budget is 3.5% of TTC.'),
        {
          type: 'restricted',
          question: 'What is the budget?',
          evidence: [{ document: 'Pay', quote: 'The FY27 budget is 3.5%' }],
          askAs: { groups: ['HR'] },
        },
      ]),
      corpus,
    );
    expect(problems).toEqual([
      expect.stringContaining(`can't read "Pay" (needs HR)`),
      expect.stringContaining('the asker can read "Pay"'),
    ]);
  });
});
