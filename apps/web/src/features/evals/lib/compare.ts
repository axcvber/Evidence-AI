import type { EvalCaseChange, EvalComparison } from '@evidence/shared';
import { pct } from './metric-format';

/** The compare page's tabs and badges. */
export const changeLabels: Record<EvalCaseChange, string> = {
  regressed: 'Regressed',
  improved: 'Improved',
  same: 'Same',
  only_base: 'Only in base',
  only_target: 'Only in target',
};

/** One side of a case's comparison as text: its outcome score, "error", or "–" when missing. */
export function sideOutcome(side: EvalComparison['cases'][number]['base']): string {
  if (!side) return '–';
  if (side.failed) return 'error';
  return side.outcome === null ? '–' : pct(side.outcome);
}
