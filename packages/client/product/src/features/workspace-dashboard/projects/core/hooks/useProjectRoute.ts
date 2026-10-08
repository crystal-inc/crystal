import { useQuery } from '@tanstack/react-query';
import type { ProjectId, TeamId } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';

export function useProjectRoute(projectId: ProjectId, linkId?: string) {
  const { catalog, hosted, queryOptions } = useWorkspaceCatalog();
  return useQuery({
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'project-route',
      hosted?.scope.key,
      projectId,
      linkId ?? null,
    ],
    enabled: hosted?.version === 2,
    queryFn: async () => {
      if (!hosted) throw new Error('Hosted project unavailable');
      if (linkId)
        hosted.links.remember(
          new URL(
            `/project/${encodeURIComponent(projectId)}?${new URLSearchParams({ linkId })}`,
            window.location.href,
          ).href,
        );
      const origin = hosted.links.capture({ kind: 'project', id: projectId });
      const api = createHostedCatalogApi(hosted.scope, origin);
      const project = await api.catalog.projects.get(
        { projectId },
        { signal: hosted.scope.signal },
      );
      const workspaces = await catalog.listWorkspaces({
        kind: 'project',
        projectId,
        teamId: project.teamId as TeamId,
      });
      // A presented parent link may accompany its actual children. This uses the
      // reviewed account/session store; a resource ID alone never supplies a link.
      if (origin.linkId)
        for (const workspace of workspaces)
          hosted.links.remember(
            new URL(
              `/workspace/${encodeURIComponent(workspace.id)}?${new URLSearchParams({ linkId: origin.linkId })}`,
              window.location.href,
            ).href,
          );
      return { project, workspaces, origin, linkId: origin.linkId };
    },
    ...queryOptions,
  });
}
