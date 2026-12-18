import { Lock } from 'lucide-react';

export interface EarlierTurn {
  role: 'user' | 'assistant';
  content: string | null;
  /** The answer used documents the viewer can't read: shown as hidden. */
  hidden?: boolean;
}

/** The conversation before a follow-up question, turn by turn. */
export function EarlierTurns({ turns }: { turns: readonly EarlierTurn[] }) {
  return turns.map((turn, i) => (
    <p key={i} className="text-sm text-muted-foreground">
      <span className="font-medium">
        {turn.role === 'user' ? 'Earlier question' : 'Earlier answer'}:
      </span>{' '}
      {turn.hidden ? <Hidden>hidden: it used documents you can&apos;t read</Hidden> : turn.content}
    </p>
  ));
}

/** Text standing in for something the viewer can't read. */
export function Hidden({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <Lock className="size-3" /> {children}
    </span>
  );
}
