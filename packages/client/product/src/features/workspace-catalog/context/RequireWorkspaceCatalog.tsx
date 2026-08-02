import type { ReactNode } from 'react';
import { useWorkspaceCatalogState } from './WorkspaceCatalogContext';

/**
 * Withholds its subtree until the catalog is ready, and reports the failure
 * when it never will be.
 *
 * `WorkspaceCatalogProvider` is deliberately non-blocking, so this is where a
 * screen declares that it cannot function without a catalog. Keeping the two
 * apart is what bounds the blast radius: the blocking UI now lives with the
 * screens that need a catalog, rather than in front of every route.
 */
export function RequireWorkspaceCatalog({ children }: { children: ReactNode }) {
  const state = useWorkspaceCatalogState();

  if (!state) {
    throw new Error(
      'RequireWorkspaceCatalog must be used within WorkspaceCatalogProvider',
    );
  }
  if (state.status === 'loading') {
    return <p role='status'>Loading workspace catalog…</p>;
  }
  if (state.status === 'error') {
    return <p role='alert'>{state.error.message}</p>;
  }

  return <>{children}</>;
}
