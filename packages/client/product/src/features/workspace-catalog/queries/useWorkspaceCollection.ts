import { useQueries, useQuery } from '@tanstack/react-query';
import type { WorkspaceQuery, WorkspaceSummary } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from './queryKeys';

function useCollectionQuery() {
  const { catalog, queryOptions, hosted, scopeKey } = useWorkspaceCatalog();
  return (query: WorkspaceQuery) => ({
    queryKey: workspaceCatalogQueryKeys.collection(
      query,
      scopeKey ?? hosted?.scope.key,
    ),
    queryFn: () => catalog.listWorkspaces(query),
    ...queryOptions,
  });
}

export function useWorkspaceCollection(query: WorkspaceQuery) {
  return useQuery(useCollectionQuery()(query));
}

/** Several collections at once, each its own cached query, combined into one result. */
export function useWorkspaceCollections<T>(
  queries: readonly WorkspaceQuery[],
  combine: (
    collections: readonly (readonly WorkspaceSummary[] | undefined)[],
  ) => T,
) {
  const collectionQuery = useCollectionQuery();
  return useQueries({
    queries: queries.map(collectionQuery),
    combine: (results) => ({
      data: combine(results.map((result) => result.data)),
      isPending: results.some((result) => result.isPending),
      isError: results.some((result) => result.isError),
      refetch: () => Promise.all(results.map((result) => result.refetch())),
    }),
  });
}
