import { demoRequestHref } from '../lib/demo-request';
import { Architecture } from './architecture';
import { EvalResults } from './eval-results';
import { Hero } from './hero';
import { HowItWorks } from './how-it-works';
import { LandingFooter } from './landing-footer';
import { LandingHeader } from './landing-header';
import { ProductShot } from './product-shot';
import { RequestDemo } from './request-demo';

/**
 * The public landing page. It calls no API, so visitors without an access code see all of it;
 * `signedIn` (a session cookie exists) only picks the header's link.
 */
export function LandingPage({
  signedIn,
  demoEmail,
  videoUrl,
}: {
  signedIn: boolean;
  demoEmail: string | undefined;
  videoUrl: string | undefined;
}) {
  const demoHref = demoEmail ? demoRequestHref(demoEmail) : null;
  return (
    <div className="flex min-h-screen flex-col">
      <LandingHeader signedIn={signedIn} demoHref={demoHref} />
      <main className="flex-1">
        <Hero demoHref={demoHref} />
        <ProductShot videoUrl={videoUrl} />
        <HowItWorks />
        <EvalResults />
        <Architecture />
        <RequestDemo demoHref={demoHref} />
      </main>
      <LandingFooter />
    </div>
  );
}
