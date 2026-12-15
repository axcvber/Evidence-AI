'use client';

import type { EvalCaseType } from '@evidence/shared';
import { evalCaseTypes } from '@evidence/shared';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { caseTypeLabels } from '../../lib/case-types';
import { type Outcome, outcomes } from '../../lib/result-outcomes';

/** Narrows the run's cases by type and outcome, and says how many are shown. */
export function ResultFilters({
  type,
  onTypeChange,
  outcome,
  onOutcomeChange,
  shown,
  total,
}: {
  type: EvalCaseType | 'all';
  onTypeChange: (type: EvalCaseType | 'all') => void;
  outcome: Outcome;
  onOutcomeChange: (outcome: Outcome) => void;
  shown: number;
  total: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={type} onValueChange={(v) => onTypeChange(v as EvalCaseType | 'all')}>
        <SelectTrigger className="w-44" aria-label="Case type">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Every type</SelectItem>
          {evalCaseTypes.map((t) => (
            <SelectItem key={t} value={t}>
              {caseTypeLabels[t]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={outcome} onValueChange={(v) => onOutcomeChange(v as Outcome)}>
        <SelectTrigger className="w-52" aria-label="Outcome">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(outcomes).map(([key, value]) => (
            <SelectItem key={key} value={key}>
              {value.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="text-sm text-muted-foreground">
        {shown} of {total} case{total === 1 ? '' : 's'}
      </span>
    </div>
  );
}
