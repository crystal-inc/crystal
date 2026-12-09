import { useState, type ReactNode } from 'react';
import { QueryClientProvider, focusManager } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import { attachFilePreviewCachePolicy } from '@/shared/file-preview/queries/filePreviewCache';
import { createQueryClient } from './queryClient';

/**
 * Wraps the app in the TanStack Query context so any feature can drive a backend call through
 * `orpc.<proc>.queryOptions()` / `.mutationOptions()`. The QueryClient is created once and kept
 * stable across React 19 StrictMode's double-mount via lazy `useState`.
 */
export function ApiProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createQueryClient);
  useMountEffect(() => attachFilePreviewCachePolicy(queryClient));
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
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}
