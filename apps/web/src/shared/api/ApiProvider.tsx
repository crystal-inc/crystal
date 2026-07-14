import { useState, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { env } from '@/env';
import { createQueryClient } from './queryClient';

/**
 * Wraps the app in the TanStack Query context so any feature can drive a backend call through
 * `orpc.<proc>.queryOptions()` / `.mutationOptions()`. The QueryClient is created once and kept
 * stable across React 19 StrictMode's double-mount via lazy `useState`. Devtools mount only outside
 * production.
 */
export function ApiProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createQueryClient);

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      {env.MODE !== 'production' && (
        <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-left" />
      )}
    </QueryClientProvider>
  );
}
