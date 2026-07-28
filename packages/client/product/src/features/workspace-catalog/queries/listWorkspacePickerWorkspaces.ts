import type {
  UserId,
  WorkspaceCatalog,
  WorkspaceSummary,
} from '@repo/workspace';

export async function listWorkspacePickerWorkspaces(
  catalog: WorkspaceCatalog,
  userId: UserId,
): Promise<readonly WorkspaceSummary[]> {
  const team = await catalog.getCurrentTeam();
  const [recent, drafts, projects] = await Promise.all([
    catalog.listWorkspaces({
      kind: 'recent',
      teamId: team.id,
      userId,
    }),
    catalog.listWorkspaces({
      kind: 'drafts',
      teamId: team.id,
      userId,
    }),
    catalog.listProjects(team.id),
  ]);
  const projectCollections = await Promise.all(
    projects.map((project) =>
      catalog.listWorkspaces({
        kind: 'project',
        teamId: team.id,
        projectId: project.id,
      }),
    ),
  );
  const lastOpenedById = new Map(
    recent.map((workspace) => [workspace.id, workspace.lastOpenedAt]),
  );
  const allLiveWorkspaces = [...drafts, ...projectCollections.flat()];
  const uniqueWorkspaces = [
    ...new Map(
      allLiveWorkspaces.map((workspace) => [workspace.id, workspace]),
    ).values(),
  ];

  return uniqueWorkspaces
    .map((workspace) => ({
      ...workspace,
      lastOpenedAt: lastOpenedById.get(workspace.id) ?? null,
    }))
    .sort(
      (first, second) =>
        (second.lastOpenedAt ?? second.updatedAt) -
        (first.lastOpenedAt ?? first.updatedAt),
    );
}
