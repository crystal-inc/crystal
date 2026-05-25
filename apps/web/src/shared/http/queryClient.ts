/**
 * Singleton TanStack Query client for apps/web. Mounted via `QueryClientProvider`
 * at the App root so every React subtree shares one cache.
 *
 * Defaults tuned for a design tool, not a feed app:
 *
 *   - `refetchOnWindowFocus: false` — refocusing the tab in the middle of a
 *     design session shouldn't trigger a refetch storm.
 *   - `refetchOnReconnect: 'always'` — coming back online IS a meaningful
 *     signal; refresh stale data immediately.
 *   - `staleTime: 60_000` — queries are fresh for a minute, then background-
 *     refetched on next access. Most server state we'll touch (workspace
 *     list, font catalog metadata, AI conversation history) changes slowly.
 *   - `gcTime: 5 * 60_000` — keep inactive queries around for 5 minutes so
 *     navigation between screens doesn't refetch.
 *   - `retry: 1` — one retry on failure. The font loader's axios layer
 *     already handles transient TTF fetch failures via its own marking
 *     scheme; RQ retries belong to non-font server calls (auth, AI, …).
 */
import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      refetchOnReconnect: 'always',
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      retry: 1,
    },
    mutations: {
      retry: 0,
    },
  },
});
