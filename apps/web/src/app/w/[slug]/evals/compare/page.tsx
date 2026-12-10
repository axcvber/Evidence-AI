import { Suspense } from 'react';
import { ComparePage } from '@/features/evals/components/compare-page';

export const metadata = { title: 'Compare eval runs' };

export default function Page() {
  // The page reads ?base=…&target=… (useSearchParams).
  return (
    <Suspense>
      <ComparePage />
    </Suspense>
  );
}
