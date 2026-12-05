import { QueryClient } from '@tanstack/react-query';

/**
 * App-wide QueryClient. Tuned for a local-first app where server calls are the exception, not the
 * norm: data goes stale slowly, no aggressive window-focus refetch, one retry on a network blip.
 * Mutations don't auto-retry — a failed capture/import should surface to the user, not silently
 * re-run. Per-call options override these defaults where a feature needs different behavior.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false },
      mutations: { retry: 0 },
    },
  });
}

export type ProductQueryClient = ReturnType<typeof createQueryClient>;
