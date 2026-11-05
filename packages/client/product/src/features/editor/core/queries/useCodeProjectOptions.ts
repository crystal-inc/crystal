import { useQuery } from '@tanstack/react-query';
import { getClientHost } from '@/platform';
import { useCodeProjectOwnerId } from '../code-projects/useCodeProjectOwnerId';

/** Account-scoped local metadata; project contents stay in ordinary local directories. */
export function useCodeProjectOptions(workspaceId: string) {
  const ownerId = useCodeProjectOwnerId();
  const host = getClientHost().localAi;
  return useQuery({
    queryKey: ['local-code-projects', ownerId, workspaceId],
    enabled: !!host?.codeProject && ownerId !== null,
    queryFn: async ({ signal }) => {
      if (!host?.codeProject) return [];
      const result = await host.codeProject(
        workspaceId,
        { action: 'list', allWorkspaces: true },
        crypto.randomUUID(),
        signal,
      );
      return 'projects' in result ? result.projects : [];
    },
    staleTime: 0,
    refetchOnMount: 'always',
  });
}
