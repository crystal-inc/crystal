import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TeamId } from '@repo/workspace';
import {
  useCurrentTeam,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import { useNavigation } from '@/navigation/RouterProvider';

/** Selection is a persisted personal preference, never the authority for a resource route. */
export function useTeamSelection() {
  const { catalog, identity, hosted, queryOptions, mutationOptions } =
    useWorkspaceCatalog();
  const client = useQueryClient();
  const { navigate } = useNavigation();
  const current = useCurrentTeam();
  const teams = useQuery({
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'teams',
      hosted?.scope.key ?? identity.userId,
    ],
    queryFn: () => catalog.listTeams(),
    ...queryOptions,
  });
  const selection = useMutation({
    ...mutationOptions,
    mutationFn: (teamId: TeamId | null) => catalog.setCurrentTeam(teamId),
    onSuccess: async (_result, teamId) => {
      hosted?.scope.assertActive();
      await client.invalidateQueries({
        queryKey: workspaceCatalogQueryKeys.currentTeam(
          identity.userId,
          hosted?.scope.key,
        ),
      });
      navigate(
        teamId === null ? { screen: 'drafts' } : { screen: 'team', teamId },
      );
    },
  });
  return {
    selectedTeamId: current.data?.id ?? null,
    teams: teams.data ?? [],
    isPending: current.isPending || teams.isPending,
    isError: current.isError || teams.isError,
    isSelecting: selection.isPending,
    selectionError: selection.isError,
    retry: () => {
      void current.refetch();
      void teams.refetch();
    },
    selectTeam: (teamId: TeamId) => selection.mutate(teamId),
    selectPersonalSpace: () => selection.mutate(null),
  };
}
