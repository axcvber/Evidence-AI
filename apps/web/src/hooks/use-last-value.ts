import { useState } from 'react';

/**
 * `value`, or the last non-null one it had. A sheet or dialog whose content comes from a value
 * (open while it isn't null) keeps showing that content while its close animation plays,
 * instead of emptying the moment the value is cleared.
 */
export function useLastValue<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}
