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

/** Cases whose right answer is "not found": nothing answers them, or the asker may not see it. */
export const expectsNotFound = (type: EvalCaseType) =>
  type === 'unanswerable' || type === 'restricted';

/** Who a case is asked as: "HR, Engineering", or a member in no group. */
export const askedAs = (groups: readonly string[]) =>
  `asked as ${groups.length > 0 ? groups.join(', ') : 'a member in no group'}`;

/** An answer status for reading: "not_found" → "not found". */
export const answerStatusLabel = (status: string) => status.replace('_', ' ');
