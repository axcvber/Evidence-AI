import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { getServerEnv } from '@/env';
import { LandingPage } from '@/features/landing/components/landing-page';
import { hasSessionCookie } from '@/lib/session-cookie';

const description =
  'Answers from your documents with verifiable citations, permission-aware search and measured quality.';

export const metadata: Metadata = {
  title: { absolute: 'Evidence AI - Answers with verifiable citations' },
  description,
  openGraph: { title: 'Evidence AI', description, type: 'website' },
};

/** Public: outside the site access gate (proxy.ts), and it calls no API. */
export default async function Home() {
  const env = getServerEnv();
  return (
    <LandingPage
      signedIn={hasSessionCookie(await cookies())}
      demoEmail={env.DEMO_REQUEST_EMAIL}
      videoUrl={env.LANDING_VIDEO_URL}
    />
  );
}
