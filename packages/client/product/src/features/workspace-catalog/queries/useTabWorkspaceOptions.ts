import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { useWorkspaceCatalogResourceQuery } from './useWorkspaceCatalogResourceQuery';
import type { WorkspaceSummary, WorkspaceQuery } from '@repo/workspace';

/** Metadata only: never acquire every document just to search its name. */
export function useTabWorkspaceOptions() {
  const { catalog, identity, hosted } = useWorkspaceCatalog();
  return useWorkspaceCatalogResourceQuery({
    key: ['tab-workspaces', identity.userId, hosted?.scope.key],
    queryFn: async () => {
      const [teams, drafts, shared, recent] = await Promise.all([
        catalog.listTeams(),
        catalog.listWorkspaces({ kind: 'drafts', userId: identity.userId }),
        catalog.listWorkspaces({
          kind: 'shared-with-me',
          userId: identity.userId,
        }),
        catalog.listWorkspaces({
          kind: 'recent',
          userId: identity.userId,
          teamId: null,
        }),
      ]);
      const projects = (
        await Promise.all(teams.map((team) => catalog.listProjects(team.id)))
      ).flat();
      const queries: WorkspaceQuery[] = projects.map((project) => ({
        kind: 'project',
        teamId: project.teamId,
        projectId: project.id,
      }));
      const collections = await Promise.all(
        queries.map((query) => catalog.listWorkspaces(query)),
      );
      const byId = new Map<string, WorkspaceSummary>();
      for (const workspace of [
        ...drafts,
        ...shared,
        ...recent,
        ...collections.flat(),
      ])
        if (workspace.trashedAt === null) byId.set(workspace.id, workspace);
      return [...byId.values()].sort(
        (a, b) =>
          (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0) ||
          a.name.localeCompare(b.name),
      );
    },
  });
}
