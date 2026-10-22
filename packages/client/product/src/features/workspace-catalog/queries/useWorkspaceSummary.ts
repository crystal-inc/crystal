import { useQuery } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from './queryKeys';

export function useWorkspaceSummary(workspaceId: string | null) {
  const { catalog, identity, queryOptions, hosted, scopeKey } =
    useWorkspaceCatalog();
  const id = workspaceId as WorkspaceId | null;

  return useQuery({
    queryKey: workspaceCatalogQueryKeys.workspaceSummary(
      null,
      identity.userId,
      id,
      scopeKey ?? hosted?.scope.key,
    ),
    queryFn: () => (id ? catalog.getWorkspace(id) : null),
    ...queryOptions,
    enabled: id !== null,
  });
}
