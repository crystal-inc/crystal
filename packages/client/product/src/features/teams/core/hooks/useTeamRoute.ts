import { useQuery } from '@tanstack/react-query';
import type { TeamId } from '@repo/workspace';
import { useProjects, useWorkspaceCatalog } from '@/features/workspace-catalog';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
export function useTeamRoute(teamId: TeamId) {
  const { catalog, hosted, identity, queryOptions } = useWorkspaceCatalog();
  const team = useQuery({
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'teams',
      hosted?.scope.key ?? identity.userId,
    ],
    queryFn: () => catalog.listTeams(),
    select: (teams) =>
      teams.find((candidate) => candidate.id === teamId) ?? null,
    ...queryOptions,
  });
  const projects = useProjects(teamId);
  return { team, projects };
}
