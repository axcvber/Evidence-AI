'use client';

import type { EvalResult } from '@evidence/shared';
import { CircleAlert, Lock, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { answerStatusLabel, caseTypeLabels } from '../../lib/case-types';
import { decimal, ms, pct, usd } from '../../lib/metric-format';
import { EarlierTurns } from '../shared/earlier-turns';
import { ResultBadges } from './result-badges';

/**
 * One case of the run, folded: its question and outcome badges; open, what was expected and
 * retrieved, the answer with the judge's reason, and the scores. A link to `#case-N` opens it.
 */
export function ResultItem({ result }: { result: EvalResult }) {
  const anchor = `case-${String(result.position)}`;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (window.location.hash === `#${anchor}`) {
      setOpen(true);
      document.getElementById(anchor)?.scrollIntoView({ block: 'center' });
    }
  }, [anchor]);
  const { scores } = result;
  const restricted = new Set(
    result.type === 'restricted' ? result.evidence.map((e) => e.document) : [],
  );
  const foundAt = result.evidence.map(
    (_, index) => result.retrieved.find((r) => r.matches.includes(index))?.rank ?? null,
  );
  const verdicts = result.citations.reduce<Record<string, number>>((acc, c) => {
    acc[c.verdict] = (acc[c.verdict] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <li id={anchor} className="scroll-mt-12">
      <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="flex cursor-pointer flex-wrap items-center gap-2 p-4">
          <span className="font-mono text-xs text-muted-foreground">#{result.position + 1}</span>
          <Badge variant="outline">{caseTypeLabels[result.type]}</Badge>
          {/* On phones the question gets its own line under the labels and badges. */}
          <span className="order-last min-w-0 basis-full font-medium sm:order-none sm:basis-0 sm:flex-1">
            {result.question}
          </span>
          <ResultBadges result={result} />
        </summary>
        <div className="space-y-4 px-4 pb-4 text-sm">
          {result.error && (
            <p className="flex items-center gap-2 text-destructive">
              <CircleAlert className="size-4" /> {result.error}
            </p>
          )}
          <EarlierTurns turns={result.history} />

          <section className="grid gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <h3 className="text-xs font-medium uppercase text-muted-foreground">
                {result.type === 'restricted' ? 'Restricted (must not be retrieved)' : 'Expected'}
              </h3>
              {result.evidence.length === 0 && (
                <p className="text-muted-foreground">Nothing: the answer is “not found”.</p>
              )}
              {result.evidence.map((e, index) => (
                <blockquote key={index} className="border-l-2 pl-3 break-words">
                  <div className="text-xs text-muted-foreground">
                    {e.document} ·{' '}
                    {result.type === 'restricted' ? (
                      'restricted'
                    ) : foundAt[index] ? (
                      <span className="font-medium text-foreground">
                        found at rank {foundAt[index]}
                      </span>
                    ) : (
                      <span className="font-medium text-destructive">not retrieved</span>
                    )}
                  </div>
                  “{e.quote}”
                </blockquote>
              ))}
            </div>
            <div className="min-w-0 space-y-2">
              <h3 className="text-xs font-medium uppercase text-muted-foreground">
                Retrieved (top {result.retrieved.length})
              </h3>
              <ol className="space-y-1">
                {result.retrieved.map((r) => (
                  <li key={r.rank} className="flex gap-2">
                    <span className="w-6 shrink-0 text-right font-mono text-xs text-muted-foreground">
                      {r.rank}
                    </span>
                    {!r.available ? (
                      // Retrieved as the case's groups, from a document this admin can't read.
                      <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                        <Lock className="size-3" /> A passage you can't read
                        {r.matches.length > 0 && result.type !== 'restricted' && (
                          <Badge variant="secondary">
                            evidence {r.matches.map((m) => m + 1).join(', ')}
                          </Badge>
                        )}
                      </div>
                    ) : (
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1 text-xs">
                          <span className="font-medium">{r.documentTitle}</span>
                          {r.rerankScore !== null && (
                            <span className="text-muted-foreground">
                              · {r.rerankScore.toFixed(2)}
                            </span>
                          )}
                          {r.matches.length > 0 && result.type !== 'restricted' && (
                            <Badge variant="secondary">
                              evidence {r.matches.map((m) => m + 1).join(', ')}
                            </Badge>
                          )}
                          {restricted.has(r.documentTitle) && (
                            <Badge variant="destructive">
                              <ShieldAlert /> restricted
                            </Badge>
                          )}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">{r.excerpt}</p>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </section>

          {result.answerStatus !== null && (
            <section className="space-y-2">
              <h3 className="text-xs font-medium uppercase text-muted-foreground">
                Answer · {answerStatusLabel(result.answerStatus)}
                {result.citations.length > 0 &&
                  ` · citations: ${Object.entries(verdicts)
                    .map(([v, n]) => `${String(n)} ${v}`)
                    .join(', ')}`}
              </h3>
              {result.answerHidden ? (
                <p className="flex items-center gap-2 text-muted-foreground">
                  <Lock className="size-4" /> Answer hidden: it may use documents you can't read.
                </p>
              ) : (
                <p className="whitespace-pre-wrap">{result.answer}</p>
              )}
              {result.referenceAnswer && (
                <p>
                  <span className="text-muted-foreground">Reference: </span>
                  {result.referenceAnswer}
                </p>
              )}
              {result.judgeReason && (
                <p>
                  <span className="text-muted-foreground">Judge: </span>
                  {result.judgeReason}
                </p>
              )}
            </section>
          )}

          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
            <div>Recall@10 {pct(scores.recallAt10)}</div>
            <div>MRR {decimal(scores.mrr)}</div>
            <div>nDCG@10 {decimal(scores.ndcgAt10)}</div>
            <div>Faithful {pct(scores.faithfulness)}</div>
            <div>Cite prec. {pct(scores.citationPrecision)}</div>
            <div>First token {ms(scores.firstTokenMs)}</div>
            <div>Latency {ms(result.latencyMs)}</div>
            <div>Cost {usd(result.costUsd)}</div>
            {!scores.reranked && (
              <div>not reranked{scores.rerankFailed ? ' (reranker failed)' : ''}</div>
            )}
          </dl>
        </div>
      </details>
    </li>
  );
}
