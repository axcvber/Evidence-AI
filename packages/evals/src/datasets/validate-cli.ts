import { fileURLToPath } from 'node:url';
import { evalCaseTypes } from '@evidence/shared';
import { fetchCorpus } from '../corpus/fetch-corpus.js';
import { handbookEvalSet } from './handbook.js';
import { validateEvalSet } from './validate.js';

// pnpm --filter @evidence/evals validate:dataset
// Checks datasets/handbook.json against the corpus (downloaded once into .cache/corpus).

const cacheDir = fileURLToPath(new URL('../../../../.cache/corpus', import.meta.url));
const set = handbookEvalSet();
const problems = validateEvalSet(set, await fetchCorpus({ cacheDir }));
const count = (type: string) => set.cases.filter((c) => c.type === type).length;
console.log(
  `${String(set.cases.length)} cases: ` +
    evalCaseTypes.map((type) => `${String(count(type))} ${type}`).join(', ') +
    `; ${String(set.cases.filter((c) => c.smoke).length)} smoke`,
);
for (const problem of problems) console.error(`  ${problem}`);
if (problems.length > 0) {
  console.error(`${String(problems.length)} problems`);
  process.exitCode = 1;
}
