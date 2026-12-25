import type { WorkspaceSummary } from '@repo/workspace';

export function workspaceLocationLabel(workspace: WorkspaceSummary): string {
  return workspace.location.kind === 'draft' ? 'Personal file' : 'Project file';
}

const visitedAt = (workspace: WorkspaceSummary) =>
  new Date(workspace.lastOpenedAt ?? workspace.updatedAt);

export function workspaceDateLabel(workspace: WorkspaceSummary): string {
  return visitedAt(workspace).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** For a narrow place: the year is said only when it is not this one. */
export function workspaceShortDateLabel(workspace: WorkspaceSummary): string {
  const date = visitedAt(workspace);
  if (date.getFullYear() !== new Date().getFullYear())
    return workspaceDateLabel(workspace);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
