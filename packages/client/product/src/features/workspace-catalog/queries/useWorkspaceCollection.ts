import { useQueries, useQuery } from '@tanstack/react-query';
import type { WorkspaceQuery, WorkspaceSummary } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { collectionQuery } from './catalogQueries';

export function useWorkspaceCollection(
  query: WorkspaceQuery,
  { enabled }: { enabled?: boolean } = {},
) {
  return useQuery({
    ...collectionQuery(useWorkspaceCatalog(), query),
    enabled,
  });
}

/** Several collections at once, each its own cached query, combined into one result. */
export function useWorkspaceCollections<T>(
  queries: readonly WorkspaceQuery[],
  combine: (
    collections: readonly (readonly WorkspaceSummary[] | undefined)[],
  ) => T,
) {
  const context = useWorkspaceCatalog();
  return useQueries({
    queries: queries.map((query) => collectionQuery(context, query)),
    combine: (results) => ({
      data: combine(results.map((result) => result.data)),
      isPending: results.some((result) => result.isPending),
      isError: results.some((result) => result.isError),
      refetch: () => Promise.all(results.map((result) => result.refetch())),
    }),
  });
}
