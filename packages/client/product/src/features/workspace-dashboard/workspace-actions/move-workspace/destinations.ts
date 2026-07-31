import type {
  Project,
  UserId,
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
  if (first.kind !== second.kind || first.teamId !== second.teamId)
    return false;
  return first.kind === 'draft'
    ? second.kind === 'draft' && first.ownerId === second.ownerId
    : second.kind === 'project' && first.projectId === second.projectId;
}

export function createMoveWorkspaceDestinations({
  projects,
  userId,
  workspace,
}: {
  projects: readonly Project[];
  userId: UserId;
  workspace: WorkspaceSummary;
}): MoveWorkspaceDestination[] {
  const availableProjects = projects.filter(
    (project) =>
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
  const draftLocation: WorkspaceLocation = {
    kind: 'draft',
    teamId: workspace.location.teamId,
    ownerId: userId,
  };

  return [
    {
      key: `draft:${workspace.location.teamId}:${userId}`,
      label: 'Drafts',
      description: 'Personal space',
      location: draftLocation,
    },
    ...availableProjects.map(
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
    ),
  ].filter(
    (destination) => !locationsEqual(destination.location, workspace.location),
  );
}
