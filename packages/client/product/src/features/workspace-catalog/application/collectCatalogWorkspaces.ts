import type {
  UserId,
  WorkspaceCatalog,
  WorkspaceQuery,
  WorkspaceSummary,
} from '@repo/workspace';

/**
 * Every file of the catalog the account can reach, once each and none in the trash: its
 * drafts, the files shared with it, its recent files and the files of every project of its
 * teams. Metadata only: no document is opened.
 */
export async function collectCatalogWorkspaces(
  catalog: WorkspaceCatalog,
  userId: UserId,
): Promise<WorkspaceSummary[]> {
  const [teams, drafts, shared, recent] = await Promise.all([
    catalog.listTeams(),
    catalog.listWorkspaces({ kind: 'drafts', userId }),
    catalog.listWorkspaces({ kind: 'shared-with-me', userId }),
    catalog.listWorkspaces({ kind: 'recent', userId, teamId: null }),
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
  return [...byId.values()];
}
