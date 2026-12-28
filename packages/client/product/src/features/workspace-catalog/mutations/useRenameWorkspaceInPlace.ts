import { useCallback } from 'react';
import type { WorkspaceId } from '@repo/workspace';
import { notifyFailure } from '@/shared/notifyFailure';
import { useWorkspaceCatalogResourceCache } from '../queries/useWorkspaceCatalogResourceCache';
import { useRenameWorkspaceMutation } from './useRenameWorkspaceMutation';

/**
 * Rename a file where its name stands. The new name is in every list before the call returns:
 * the catalog answers later, and the old name would show in between.
 */
export function useRenameWorkspaceInPlace(): (
  id: WorkspaceId,
  name: string,
) => void {
  const cache = useWorkspaceCatalogResourceCache();
  const { mutateAsync } = useRenameWorkspaceMutation();
  return useCallback(
    (id, name) => {
      cache.showName(id, name);
      // On the promise, not the mutation's own callback: the row may be gone by then.
      mutateAsync({ id, name }).catch((error: unknown) => {
        void cache.invalidate();
        notifyFailure(error, "Couldn't rename file. Try again.");
      });
    },
    [cache, mutateAsync],
  );
}
