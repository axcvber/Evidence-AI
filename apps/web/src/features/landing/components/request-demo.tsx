import { Button } from '@/components/ui/button';

/** Demos are issued by hand (`pnpm demo:issue`): a request is an email. */
export function RequestDemo({ demoHref }: { demoHref: string | null }) {
  return (
    <section id="request-a-demo" className="mx-auto max-w-6xl scroll-mt-16 px-6 py-20">
      <div className="relative isolate overflow-hidden rounded-2xl bg-primary px-6 py-16 text-center text-primary-foreground sm:px-12">
        <CtaBackground />
        <h2 className="text-3xl font-semibold tracking-tight">Try it on a workspace of your own</h2>
        <p className="mx-auto mt-3 max-w-2xl text-primary-foreground/85">
          A demo is a private copy of a seeded workspace: 111 handbook pages shared between HR and
          Engineering, conversations with citations, and eval runs to compare. You sign in as each
          persona and see what they can and can’t read. It stays yours for a few days.
        </p>
        {demoHref ? (
          <Button asChild size="lg" variant="secondary" className="mt-8 h-11 px-5 text-base">
            <a href={demoHref}>Request a demo</a>
          </Button>
        ) : (
          <p className="mt-8 font-medium">Demos are by invitation.</p>
        )}
      </div>
    </section>
  );
}

/** A faint dot grid that fades out toward the middle, so the text stays clear. Decorative. */
function CtaBackground() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-10"
      style={{
        backgroundImage:
          'radial-gradient(color-mix(in oklch, var(--primary-foreground) 22%, transparent) 1px, transparent 1px)',
        backgroundSize: '22px 22px',
        maskImage: 'radial-gradient(ellipse 55% 65% at 50% 50%, transparent 40%, black 100%)',
      }}
    />
  );
}
