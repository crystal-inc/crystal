import type { WorkspaceSummary } from '@repo/workspace';
import { lastUsedAt } from '../../shared/lastUsedFirst';

export function workspaceLocationLabel(workspace: WorkspaceSummary): string {
  return workspace.location.kind === 'draft' ? 'Personal file' : 'Project file';
}

export function workspaceDateLabel(workspace: WorkspaceSummary): string {
  return new Date(lastUsedAt(workspace)).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** For a narrow place: the year is said only when it is not this one. */
export function workspaceShortDateLabel(workspace: WorkspaceSummary): string {
  const date = new Date(lastUsedAt(workspace));
  if (date.getFullYear() !== new Date().getFullYear())
    return workspaceDateLabel(workspace);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
