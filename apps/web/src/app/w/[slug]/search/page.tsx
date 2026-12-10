import { Suspense } from 'react';
import { SearchPage } from '@/features/search/components/search-page';

export const metadata = { title: 'Search' };
export default function Page() {
  // SearchPage reads the question from the URL (useSearchParams).
  return (
    <Suspense>
      <SearchPage />
    </Suspense>
  );
}
