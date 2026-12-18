import type { SearchCandidate } from '@evidence/shared';
import { Badge } from '@/components/ui/badge';

/** Which list found the passage: words, meaning, or both (hybrid search at work). */
export function MatchHint({ result }: { result: SearchCandidate }) {
  const label =
    result.keywordRank !== null && result.semanticRank !== null
      ? 'Words and meaning'
      : result.keywordRank !== null
        ? 'Words'
        : 'Meaning';
  return (
    <Badge variant="outline" className="font-normal text-muted-foreground">
      {label}
    </Badge>
  );
}
