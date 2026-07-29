import { useQuery } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from './queryKeys';

export function useWorkspaceSummary(workspaceId: string | null) {
  const { catalog, identity, queryOptions } = useWorkspaceCatalog();
  const id = workspaceId as WorkspaceId | null;

  return useQuery({
    queryKey: workspaceCatalogQueryKeys.workspaceSummary(identity.userId, id),
    queryFn: async () => {
      if (!id) return null;
      const team = await catalog.getCurrentTeam();
      const recent = await catalog.listWorkspaces({
        kind: 'recent',
        teamId: team.id,
        userId: identity.userId,
      });
      return recent.find((entry) => entry.id === id) ?? null;
    },
    enabled: id !== null,
    ...queryOptions,
  });
}
