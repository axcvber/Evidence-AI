import Image from 'next/image';
import askScreenshot from '../../../../public/landing/ask.png';

/** The Ask page with a cited answer and its source open. The demo video (PHASES 5.11) goes here. */
export function ProductShot() {
  return (
    <section className="mx-auto max-w-6xl px-6 pb-20">
      <figure className="overflow-hidden rounded-xl border bg-muted shadow-sm">
        <Image
          src={askScreenshot}
          alt="The Ask page: an answer about paid time off with numbered citations, and the cited passage open beside it"
          priority
          sizes="(min-width: 1152px) 1104px, 100vw"
          className="h-auto w-full"
        />
      </figure>
    </section>
  );
}
