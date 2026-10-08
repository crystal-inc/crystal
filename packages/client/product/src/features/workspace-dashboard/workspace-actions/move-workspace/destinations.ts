import type {
  Project,
  WorkspaceLocation,
  WorkspaceSummary,
} from '@repo/workspace';

export interface MoveWorkspaceDestination {
  key: string;
  label: string;
  description: string;
  location: WorkspaceLocation;
}

function shortProjectId(id: string): string {
  return id.slice(0, 8);
}

function locationsEqual(
  first: WorkspaceLocation,
  second: WorkspaceLocation,
): boolean {
  return first.kind === 'project' && second.kind === 'project'
    ? first.teamId === second.teamId && first.projectId === second.projectId
    : first.kind === 'draft' &&
        second.kind === 'draft' &&
        first.userId === second.userId;
}

export function createMoveWorkspaceDestinations({
  projects,
  workspace,
}: {
  projects: readonly Project[];
  workspace: WorkspaceSummary;
}): MoveWorkspaceDestination[] {
  const availableProjects = projects.filter(
    (project) =>
      workspace.location.kind === 'project' &&
      project.teamId === workspace.location.teamId &&
      project.trashedAt === null,
  );
  const projectNameCounts = availableProjects.reduce<Map<string, number>>(
    (counts, project) => {
      counts.set(project.name, (counts.get(project.name) ?? 0) + 1);
      return counts;
    },
    new Map(),
  );

  // Every destination is a project, so the workspace's own is the only one
  // filtered out — a move is always from one project to another.
  return availableProjects
    .map(
      (project): MoveWorkspaceDestination => ({
        key: `project:${project.id}`,
        label: project.name,
        description:
          projectNameCounts.get(project.name) === 1
            ? 'Project'
            : `Project · ${shortProjectId(project.id)}`,
        location: {
          kind: 'project',
          teamId: project.teamId,
          projectId: project.id,
        },
      }),
    )
    .filter(
      (destination) =>
        !locationsEqual(destination.location, workspace.location),
    );
}

/** Hosted destinations are advisory rows from the current server capabilities. */
export function createHostedMoveDestinations(
  teams: readonly import('@repo/api-contracts').TeamSummary[],
  projects: readonly import('@repo/api-contracts').ProjectRecord[],
): {
  key: string;
  label: string;
  destination: import('@repo/api-contracts').TransferDestination;
}[] {
  const names = new Map(teams.map((team) => [team.id, team.name]));
  return [
    { key: 'draft', label: 'Personal Drafts', destination: { kind: 'draft' } },
    ...[...new Map(projects.map((project) => [project.id, project])).values()]
      .filter((project) => project.capabilities.canCreateChild)
      .map((project) => ({
        key: `project:${project.id}`,
        label: names.has(project.teamId)
          ? `${names.get(project.teamId)} / ${project.name}`
          : project.name,
        destination: { kind: 'project' as const, projectId: project.id },
      })),
  ];
}
