import {
  type Project,
  type WorkspaceLocation,
  type WorkspaceSummary,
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
