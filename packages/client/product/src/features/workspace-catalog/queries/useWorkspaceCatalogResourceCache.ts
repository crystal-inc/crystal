import { useOptionalWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { UserId, WorkspaceId, WorkspaceSummary } from '@repo/workspace';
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
       * Fetch the lists ordered by the last visit that no screen shows again
       * now. The catalog announces a visit itself, which reads the lists on the
       * screen again but only marks an unseen one stale: the screen that shows
       * it next would draw the old order first and then reorder it.
       */
      refreshVisitOrder: () =>
        client.refetchQueries({
          queryKey: workspaceCatalogQueryKeys.collections(),
          predicate: ({ queryKey }) =>
            workspaceCatalogQueryKeys.isOrderedByVisit(queryKey),
          type: 'inactive',
        }),
      /** Show a file under `name` wherever it is listed, until the catalog is read again. */
      showName: (id: WorkspaceId, name: string) => {
        const named = (workspace: WorkspaceSummary) =>
          workspace.id === id ? { ...workspace, name } : workspace;
        const summaries = workspaceCatalogQueryKeys.workspaceSummaries();
        const collections = workspaceCatalogQueryKeys.collections();
        // A read under way would answer with the old name. A first read is left to finish.
        for (const queryKey of [summaries, collections])
          void client.cancelQueries({
            queryKey,
            predicate: ({ state }) => state.data !== undefined,
          });
        client.setQueriesData<WorkspaceSummary | null>(
          { queryKey: summaries },
          (workspace) => workspace && named(workspace),
        );
        client.setQueriesData<readonly WorkspaceSummary[]>(
          { queryKey: collections },
          (workspaces) => workspaces?.map(named),
        );
      },
      invalidateCurrentTeam: (userId: UserId, scope?: string) =>
        invalidateQueriesIncludingInFlight(
          client,
          workspaceCatalogQueryKeys.currentTeam(userId, scope ?? currentScope),
        ),
    }),
    [client, nativeScope, currentScope],
  );
}
