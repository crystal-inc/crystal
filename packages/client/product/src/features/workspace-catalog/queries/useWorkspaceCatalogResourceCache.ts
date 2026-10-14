import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { type UserId } from '@repo/workspace';
import { workspaceCatalogQueryKeys } from './queryKeys';

/** A public cache seam: callers keep resource suffixes, while raw catalog keys stay here. */
export function useWorkspaceCatalogResourceCache() {
  const client = useQueryClient();
  return useMemo(
    () => ({
      invalidate: (key: readonly unknown[] = []) =>
        client.invalidateQueries({
          queryKey: [...workspaceCatalogQueryKeys.all, ...key],
        }),
      getState: <T>(key: readonly unknown[]) =>
        client.getQueryState<T>([...workspaceCatalogQueryKeys.all, ...key]),
      invalidateCurrentTeam: (userId: UserId, scope?: string) =>
        client.invalidateQueries({
          queryKey: workspaceCatalogQueryKeys.currentTeam(userId, scope),
        }),
    }),
    [client],
  );
}
