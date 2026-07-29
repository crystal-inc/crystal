import { useQuery } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from './queryKeys';
import { useCurrentTeam } from './useCurrentTeam';

export function useWorkspaceSummary(workspaceId: string | null) {
  const { catalog, identity, queryOptions } = useWorkspaceCatalog();
  const id = workspaceId as WorkspaceId | null;
  const currentTeam = useCurrentTeam({ enabled: id !== null });
  const teamId = currentTeam.data?.id ?? null;

  return useQuery({
    queryKey: workspaceCatalogQueryKeys.workspaceSummary(
      teamId,
      identity.userId,
      id,
    ),
    queryFn: async () => {
      if (currentTeam.error) throw currentTeam.error;
      if (!id || !teamId) return null;
      const recent = await catalog.listWorkspaces({
        kind: 'recent',
        teamId,
        userId: identity.userId,
      });
      return recent.find((entry) => entry.id === id) ?? null;
    },
    ...queryOptions,
    enabled: id !== null && (teamId !== null || currentTeam.isError),
  });
}
