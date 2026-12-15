import type { Metadata } from 'next';
import { Geist } from 'next/font/google';
import { cookies } from 'next/headers';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { Providers } from '@/components/providers';
import { TimeZoneProvider } from '@/components/time-zone';
import { TIME_ZONE_COOKIE, validTimeZone } from '@/lib/time-zone';
import { cn } from '@/lib/utils';
import './globals.css';

const geist = Geist({ subsets: ['latin'], variable: '--font-sans' });

export const metadata: Metadata = {
  title: { default: 'Evidence AI', template: '%s · Evidence AI' },
  description: 'Answers from your documents, with verifiable citations.',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page renders per request: its scripts need the nonce of that request's
  // Content-Security-Policy (proxy.ts), which a page prerendered at build time can't have.
  await connection();
  // Times render on the server in the visitor's zone once the browser has saved it.
  const timeZone = validTimeZone((await cookies()).get(TIME_ZONE_COOKIE)?.value);
  return (
    <html lang="en" className={cn('font-sans', geist.variable)}>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <TimeZoneProvider timeZone={timeZone}>
          <Providers>{children}</Providers>
        </TimeZoneProvider>
      </body>
    </html>
  );
}
