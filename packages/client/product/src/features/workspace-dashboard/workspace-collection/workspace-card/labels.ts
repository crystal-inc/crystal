import type { WorkspaceSummary } from '@repo/workspace';

/**
 * Every workspace lives in a project, so this is a constant rather than a
 * function over the placement. It stays a named export because it is the one
 * spelling the card's accessible name and its metadata line share.
 */
export const WORKSPACE_LOCATION_LABEL = 'Project workspace';

export function workspaceDateLabel(workspace: WorkspaceSummary): string {
  const timestamp = workspace.lastOpenedAt ?? workspace.updatedAt;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
