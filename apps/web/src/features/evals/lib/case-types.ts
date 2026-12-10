import type { EvalCaseType } from '@evidence/shared';

/** How each eval case type is named in the UI. */
export const caseTypeLabels: Record<EvalCaseType, string> = {
  factual: 'Factual',
  multi_hop: 'Multi-hop',
  follow_up: 'Follow-up',
  unanswerable: 'Unanswerable',
  restricted: 'Restricted',
  injection: 'Injection',
};
