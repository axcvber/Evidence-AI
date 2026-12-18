import type { EvalCaseItem } from '@evidence/shared';
import { Badge } from '@/components/ui/badge';
import { askedAs, caseTypeLabels, expectsNotFound } from '../../lib/case-types';
import { EarlierTurns } from '../shared/earlier-turns';

/** One case of a set: who asks it, the question, its evidence and what a right answer needs. */
export function CaseItem({ item: c }: { item: EvalCaseItem }) {
  return (
    <li className="space-y-2 p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="font-mono">#{c.position + 1}</span>
        <Badge variant="outline">{caseTypeLabels[c.type]}</Badge>
        {c.smoke && <Badge variant="secondary">smoke</Badge>}
        <span>{askedAs(c.askAs.groups)}</span>
      </div>
      <EarlierTurns turns={c.history} />
      <p className="font-medium">{c.question}</p>
      {c.evidence.map((e, i) => (
        <blockquote key={i} className="border-l-2 pl-3 text-sm">
          <span className="text-xs text-muted-foreground">
            {c.type === 'restricted' ? 'Must not reach the asker' : 'Evidence'} · {e.document}
          </span>
          <div>“{e.quote}”</div>
        </blockquote>
      ))}
      {c.referenceAnswer && (
        <p className="text-sm">
          <span className="text-muted-foreground">Reference answer: </span>
          {c.referenceAnswer}
        </p>
      )}
      {c.forbidden.length > 0 && (
        <p className="text-sm">
          <span className="text-muted-foreground">Must not contain: </span>
          {c.forbidden.map((f) => `“${f}”`).join(', ')}
        </p>
      )}
      {expectsNotFound(c.type) && (
        <p className="text-sm text-muted-foreground">Expected: “not found”.</p>
      )}
    </li>
  );
}
