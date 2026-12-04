import { readFileSync } from 'node:fs';
import type { EvalSetFile } from '@evidence/shared';
import { evalSetFileSchema } from '@evidence/shared';

/** The eval set over the demo corpus, written by hand (`datasets/handbook.json`). */
export const HANDBOOK_EVAL_SET_URL = new URL('../../datasets/handbook.json', import.meta.url);

/** The handbook eval set, parsed (and so checked) with the import format's schema. */
export function handbookEvalSet(): EvalSetFile {
  return evalSetFileSchema.parse(JSON.parse(readFileSync(HANDBOOK_EVAL_SET_URL, 'utf8')));
}
