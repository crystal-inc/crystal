import { useState, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { env } from '@/env';
import { createQueryClient } from './queryClient';

/**
 * Wraps the app in the TanStack Query context so any feature can drive a backend call through
 * `orpc.<proc>.queryOptions()` / `.mutationOptions()`. The QueryClient is created once and kept
 * stable across React 19 StrictMode's double-mount via lazy `useState`.
 *
 * Devtools are opt-in (`VITE_QUERY_DEVTOOLS=true`) on top of a dev build — the
 * floating button overlaps editor chrome, so it shouldn't show up unasked.
 */
export function ApiProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createQueryClient);
  const showQueryDevtools =
    import.meta.env.DEV && env.VITE_QUERY_DEVTOOLS === 'true';

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      {showQueryDevtools && (
        <ReactQueryDevtools
          initialIsOpen={false}
          buttonPosition='bottom-left'
        />
      )}
    </QueryClientProvider>
  );
}
