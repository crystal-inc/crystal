import type { WorkspaceSummary } from '@repo/workspace';

export function workspaceLocationLabel(workspace: WorkspaceSummary): string {
  return workspace.location.kind === 'draft' ? 'Personal file' : 'Project file';
}

export function workspaceDateLabel(workspace: WorkspaceSummary): string {
  const timestamp = workspace.lastOpenedAt ?? workspace.updatedAt;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
