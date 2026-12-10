import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * Placeholder rows for a list that is loading: `count` skeletons of the same height, stacked.
 * `itemClassName` sets the row height (and anything else) to match the real rows.
 */
export function ListSkeleton({
  count = 3,
  itemClassName = 'h-14',
  className,
}: {
  count?: number;
  itemClassName?: string;
  className?: string;
}) {
  return (
    <div className={cn('space-y-2', className)}>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className={cn('w-full', itemClassName)} />
      ))}
    </div>
  );
}
