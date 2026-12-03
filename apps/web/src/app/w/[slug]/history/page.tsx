import { Suspense } from 'react';
import { HistoryPage } from '@/features/history/history-page';

export const metadata = { title: 'History' };
export default function Page() {
  // HistoryPage reads the search from the URL (useSearchParams).
  return (
    <Suspense>
      <HistoryPage />
    </Suspense>
  );
}
