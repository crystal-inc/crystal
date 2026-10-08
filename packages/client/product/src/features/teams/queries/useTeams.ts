import { useQuery } from '@tanstack/react-query';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';

export const teamQueryKeys = {
  all: (scope: string) =>
    [...workspaceCatalogQueryKeys.all, 'team-management', scope] as const,
  team: (scope: string, teamId: string) =>
    [
      ...workspaceCatalogQueryKeys.all,
      'team-management',
      scope,
      teamId,
    ] as const,
};

/** Shares the neutral Team list with route and selection consumers. */
export function useTeams() {
  const { catalog, hosted, identity, queryOptions } = useWorkspaceCatalog();
  return useQuery({
    ...queryOptions,
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'teams',
      hosted?.scope.key ?? identity.userId,
    ],
    queryFn: () => catalog.listTeams(),
  });
}

export function useTeamDetails(teamId: string) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  return useQuery({
    ...queryOptions,
    queryKey: [
      ...teamQueryKeys.team(hosted?.scope.key ?? 'unavailable', teamId),
      'details',
    ],
    enabled: hosted?.version === 2,
    queryFn: async ({ signal }) => {
      if (!hosted || hosted.version !== 2)
        throw new Error('Team management is unavailable.');
      hosted.scope.assertActive();
      const result = await hosted.api.teams.get({ teamId }, { signal });
      hosted.scope.assertActive();
      return result;
    },
  });
}
