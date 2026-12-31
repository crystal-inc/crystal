import { useQuery } from '@tanstack/react-query';
import {
  teamsQuery,
  useWorkspaceCatalogResourceQuery,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';

export const teamQueryKeys = {
  all: (scope: string) => ['team-management', scope] as const,
  team: (scope: string, teamId: string) =>
    ['team-management', scope, teamId] as const,
};

/** Shares the neutral Team list with route and selection consumers. */
export function useTeams() {
  return useQuery(teamsQuery(useWorkspaceCatalog()));
}

export function useTeamDetails(teamId: string) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  return useWorkspaceCatalogResourceQuery({
    ...queryOptions,
    key: [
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
