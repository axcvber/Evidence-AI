import type { EvalResult } from '@evidence/shared';
import { Badge } from '@/components/ui/badge';
import { resultBadges } from '../../lib/result-outcomes';

/** The case's outcome at a glance, each badge with words (never colour alone). */
export function ResultBadges({ result }: { result: EvalResult }) {
  return (
    <span className="flex flex-wrap gap-1">
      {resultBadges(result).map((b) => (
        <Badge key={b.label} variant={b.bad ? 'destructive' : 'secondary'}>
          {b.label}
        </Badge>
      ))}
    </span>
  );
}
