import { Suspense } from 'react';
import { AskPage } from '@/features/ask/ask-page';

export const metadata = { title: 'Ask' };
export default function Page() {
  // AskPage reads the open conversation from the URL (useSearchParams).
  return (
    <Suspense>
      <AskPage />
    </Suspense>
  );
}
