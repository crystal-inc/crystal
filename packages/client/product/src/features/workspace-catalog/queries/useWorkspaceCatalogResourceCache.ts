import { useOptionalWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { type UserId } from '@repo/workspace';
import { invalidateQueriesIncludingInFlight } from '@/shared/api/invalidateQueries';
import { workspaceCatalogQueryKeys } from './queryKeys';

/** A public cache seam: callers keep resource suffixes, while raw catalog keys stay here. */
export function useWorkspaceCatalogResourceCache() {
  const client = useQueryClient();
  const catalog = useOptionalWorkspaceCatalog();
  const nativeScope =
    catalog?.origin?.kind === 'local' ? catalog.scopeKey : undefined;
  const currentScope = catalog?.scopeKey ?? catalog?.hosted?.scope.key;
  return useMemo(
    () => ({
      invalidate: (key: readonly unknown[] = []) =>
        invalidateQueriesIncludingInFlight(
          client,
          key.length
            ? workspaceCatalogQueryKeys.resource(key, nativeScope)
            : workspaceCatalogQueryKeys.all,
        ),
      getState: <T>(key: readonly unknown[]) =>
        client.getQueryState<T>(
          workspaceCatalogQueryKeys.resource(key, nativeScope),
        ),
      /**
       * Fetch every Recent list again now, including lists no screen shows.
       * Invalidating only marks an unseen list stale, so the screen that
       * shows it next would draw the old order first and then reorder it.
       */
      refreshRecent: () =>
        client.refetchQueries({
          queryKey: workspaceCatalogQueryKeys.collections(),
          // ['workspace-catalog', 'collections', scope?, 'recent', …]
          predicate: ({ queryKey: [, , kind, scopedKind] }) =>
            kind === 'recent' || scopedKind === 'recent',
          type: 'all',
        }),
      invalidateCurrentTeam: (userId: UserId, scope?: string) =>
        invalidateQueriesIncludingInFlight(
          client,
          workspaceCatalogQueryKeys.currentTeam(userId, scope ?? currentScope),
        ),
    }),
    [client, nativeScope, currentScope],
  );
}
