import {
  defaultShouldDehydrateQuery,
  environmentManager,
  QueryClient,
} from '@tanstack/react-query';
import { isApiError } from '@/lib/api/api-error';

function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Above zero, so data prefetched on the server isn't refetched as soon as it hydrates.
        staleTime: 30_000,
        // Retrying a 4xx (forbidden, not found, invalid) only repeats the same answer.
        retry: (failureCount, error) =>
          !(isApiError(error) && error.status < 500) && failureCount < 2,
      },
      dehydrate: {
        // Pending queries too, so a page may stream a prefetch it doesn't await.
        shouldDehydrateQuery: (query) =>
          defaultShouldDehydrateQuery(query) || query.state.status === 'pending',
        // Next.js redacts server errors itself and needs its own errors to reach it.
        shouldRedactErrors: () => false,
      },
    },
  });
}

let browserQueryClient: QueryClient | undefined;

/**
 * TanStack Query's Next.js setup (Advanced Server Rendering guide): a new client for every
 * server render, one client for the browser's whole session.
 */
export function getQueryClient(): QueryClient {
  if (environmentManager.isServer()) return makeQueryClient();
  browserQueryClient ??= makeQueryClient();
  return browserQueryClient;
}
