import { useQuery } from '@tanstack/react-query';
import { getClientHost } from '@/platform';
import { useEditorTabsOwner } from '../hooks/useEditorTabs';

/** Account-scoped local metadata; project contents stay in ordinary local directories. */
export function useCodeProjectOptions(workspaceId: string) {
  const { ownerId } = useEditorTabsOwner();
  const host = getClientHost().localAi;
  return useQuery({
    queryKey: ['local-code-projects', ownerId, workspaceId],
    enabled: !!host?.codeProject,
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
