import { useQuery } from '@tanstack/react-query';
import type { WorkspaceQuery } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from './queryKeys';

export function useWorkspaceCollection(query: WorkspaceQuery) {
  const { catalog, queryOptions, hosted, scopeKey } = useWorkspaceCatalog();
  return useQuery({
    queryKey: workspaceCatalogQueryKeys.collection(
      query,
      scopeKey ?? hosted?.scope.key,
    ),
    queryFn: () => catalog.listWorkspaces(query),
    ...queryOptions,
  });
}
