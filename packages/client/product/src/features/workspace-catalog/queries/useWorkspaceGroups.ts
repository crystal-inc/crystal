import { useQuery } from '@tanstack/react-query';
import type { TeamId, WorkspaceId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from './queryKeys';

export interface WorkspaceGroup {
  readonly id: string;
  readonly name: string;
  readonly workspaceIds: readonly WorkspaceId[];
}

/**
 * Reads the catalogue hierarchy as one query so consumers can join other local
 * projections through workspace identity without duplicating project identity.
 */
export function useWorkspaceGroups(teamId: TeamId, enabled = true) {
  const { catalog, identity, queryOptions } = useWorkspaceCatalog();

  return useQuery({
    queryKey: workspaceCatalogQueryKeys.groups(teamId, identity.userId),
    queryFn: async (): Promise<WorkspaceGroup[]> => {
      const projects = (await catalog.listProjects(teamId)).filter(
        (project) => project.trashedAt === null,
      );
      const [projectWorkspaces, draftWorkspaces] = await Promise.all([
        Promise.all(
          projects.map(async (project) => ({
            project,
            workspaces: await catalog.listWorkspaces({
              kind: 'project',
              teamId,
              projectId: project.id,
            }),
          })),
        ),
        catalog.listWorkspaces({
          kind: 'drafts',
          teamId,
          userId: identity.userId,
        }),
      ]);

      return [
        ...projectWorkspaces.map(({ project, workspaces }) => ({
          id: project.id,
          name: project.name,
          workspaceIds: workspaces
            .filter((workspace) => workspace.trashedAt === null)
            .map((workspace) => workspace.id),
        })),
        {
          id: `drafts:${teamId}:${identity.userId}`,
          name: 'Drafts',
          workspaceIds: draftWorkspaces
            .filter((workspace) => workspace.trashedAt === null)
            .map((workspace) => workspace.id),
        },
      ];
    },
    ...queryOptions,
    enabled,
  });
}
