import {
  useWorkspaceCatalogResourceCache,
  useWorkspaceCatalogResourceQuery,
  useCurrentTeam,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';

import { useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useMutation } from '@tanstack/react-query';
import { type TeamId, type ProjectId } from '@repo/workspace';

import { useCatalogNavigation } from '@/features/workspace-catalog';

/** Selection is a persisted personal preference, never the authority for a resource route. */
export function useTeamSelection() {
  const { catalog, identity, hosted, queryOptions, mutationOptions } =
    useWorkspaceCatalog();
  const client = useWorkspaceCatalogResourceCache();
  const { captureNavigation } = useCatalogNavigation();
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
  const teams = useWorkspaceCatalogResourceQuery({
    key: ['teams', hosted?.scope.key ?? identity.userId],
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
      projectId?: ProjectId;
    }) => catalog.setCurrentTeam(teamId),
    onSuccess: async (_result, intent) => {
      const { teamId } = intent;
      if (!isCurrent(intent.attempt)) return;
      await client.invalidateCurrentTeam(identity.userId, hosted?.scope.key);
      if (!isCurrent(intent.attempt)) return;
      intent.navigate(
        intent.projectId
          ? { screen: 'project', projectId: intent.projectId }
          : teamId === null
            ? { screen: 'drafts' }
            : { screen: 'team', teamId },
      );
    },
  });
  return {
    selectedTeamId: current.data?.id ?? null,
    currentTeam: current.data,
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
    selectProject: (
      teamId: TeamId,
      projectId: ProjectId,
      navigate = captureNavigation(),
    ) => {
      const id = ++attempt.current;
      if (!isCurrent(id) || !navigate.isCurrent()) return;
      selection.mutate({ teamId, projectId, attempt: id, navigate });
    },
    selectPersonalSpace: () =>
      selection.mutate({
        teamId: null,
        attempt: ++attempt.current,
        navigate: captureNavigation(),
      }),
  };
}
