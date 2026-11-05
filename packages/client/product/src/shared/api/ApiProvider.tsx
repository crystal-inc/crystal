import { useState, type ReactNode } from 'react';
import { QueryClientProvider, focusManager } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { attachFilePreviewCachePolicy } from '@/shared/file-preview/filePreviewCache';
import { env } from '@/env';
import { createQueryClient } from './queryClient';
import { getClientHost } from '@/platform';
import { connectCodeProjectQueries } from '@/features/editor/core/queries/codeProjectQueries';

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
  useMountEffect(() => attachFilePreviewCachePolicy(queryClient));
  useMountEffect(() =>
    connectCodeProjectQueries(queryClient, getClientHost().localAi),
  );
  useMountEffect(() => {
    // Query owns teardown and reinstallation as its subscribers mount/unmount.
    // A separate mail window can return focus without changing visibility.
    focusManager.setEventListener((onFocus) => {
      const notify = () => onFocus();
      window.addEventListener('focus', notify);
      window.addEventListener('visibilitychange', notify);
      return () => {
        window.removeEventListener('focus', notify);
        window.removeEventListener('visibilitychange', notify);
      };
    });
  });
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
