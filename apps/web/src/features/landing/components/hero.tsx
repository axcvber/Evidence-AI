import { ArrowDown } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function Hero({ demoHref }: { demoHref: string | null }) {
  return (
    <section className="mx-auto max-w-6xl px-6 pt-16 pb-12 text-center sm:pt-24">
      <p className="text-sm font-medium text-primary">Enterprise knowledge assistant</p>
      <h1 className="mx-auto mt-3 max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
        Answers from your documents, with verifiable citations
      </h1>
      <p className="mx-auto mt-5 max-w-2xl text-lg text-pretty text-muted-foreground">
        Ask in plain language and get an answer where every sentence cites its source, and every
        citation is checked against the passage. People only ever search what they are allowed to
        read, and answer quality is measured with evals.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        {demoHref && (
          <Button asChild size="lg" className="h-11 px-5 text-base">
            <a href={demoHref}>Request a demo</a>
          </Button>
        )}
        <Button asChild size="lg" variant="outline" className="h-11 px-5 text-base">
          <a href="#how-it-works">
            See how it works <ArrowDown />
          </a>
        </Button>
      </div>
    </section>
  );
}
