import { useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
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
  const { captureNavigation } = useNavigation();
  const alive = useRef(false);
  const attempt = useRef(0);
  useMountEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      attempt.current += 1;
    };
  });
  const isCurrent = (id: number) => {
    if (!alive.current || attempt.current !== id) return false;
    try {
      hosted?.scope.assertActive();
      return true;
    } catch {
      return false;
    }
  };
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
    mutationFn: ({
      teamId,
    }: {
      teamId: TeamId | null;
      attempt: number;
      navigate: ReturnType<typeof captureNavigation>;
    }) => catalog.setCurrentTeam(teamId),
    onSuccess: async (_result, intent) => {
      const { teamId } = intent;
      if (!isCurrent(intent.attempt)) return;
      await client.invalidateQueries({
        queryKey: workspaceCatalogQueryKeys.currentTeam(
          identity.userId,
          hosted?.scope.key,
        ),
      });
      if (!isCurrent(intent.attempt)) return;
      intent.navigate(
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
    selectTeam: (teamId: TeamId) =>
      selection.mutate({
        teamId,
        attempt: ++attempt.current,
        navigate: captureNavigation(),
      }),
    selectPersonalSpace: () =>
      selection.mutate({
        teamId: null,
        attempt: ++attempt.current,
        navigate: captureNavigation(),
      }),
  };
}
