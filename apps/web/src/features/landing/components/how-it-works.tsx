import { FileSearch, Quote, ShieldCheck, ShieldAlert } from 'lucide-react';
import type { ReactNode } from 'react';

const points: { icon: ReactNode; title: string; text: string }[] = [
  {
    icon: <ShieldCheck />,
    title: 'Permissions before retrieval',
    text: 'Each workspace is isolated by row-level security, and a document’s sharing is applied inside the search query itself. Nothing someone can’t read ever reaches the model.',
  },
  {
    icon: <FileSearch />,
    title: 'Hybrid search, reranked',
    text: 'Vector and keyword search run together and are merged, then a reranker keeps the passages that actually answer the question.',
  },
  {
    icon: <Quote />,
    title: 'Every sentence cited and checked',
    text: 'Answers cite a numbered source for each sentence, or say they can’t find the answer. A second model checks each citation against its passage and flags the ones it doesn’t support.',
  },
  {
    icon: <ShieldAlert />,
    title: 'Documents are untrusted input',
    text: 'Text in uploaded files is treated as data, never as instructions: hidden prompts, links and forged citations are neutralised, and eval cases try them on every run.',
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="scroll-mt-16 border-y bg-muted/40">
      <div className="mx-auto max-w-6xl px-6 py-20">
        <h2 className="text-3xl font-semibold tracking-tight">How it works</h2>
        <p className="mt-3 max-w-2xl text-muted-foreground">
          Built like a production product: security is enforced in the database and the search
          query, not in the prompt.
        </p>
        <ul className="mt-10 grid gap-6 sm:grid-cols-2">
          {points.map((point) => (
            <li key={point.title} className="rounded-xl border bg-card p-6">
              <div className="flex size-10 items-center justify-center rounded-lg bg-secondary text-secondary-foreground [&_svg]:size-5">
                {point.icon}
              </div>
              <h3 className="mt-4 font-semibold">{point.title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{point.text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
