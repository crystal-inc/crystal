import type { WorkspaceSummary } from '@repo/workspace';

export function workspaceLocationLabel(workspace: WorkspaceSummary): string {
  return workspace.location.kind === 'draft' ? 'Draft' : 'Project workspace';
}

export function workspaceDateLabel(workspace: WorkspaceSummary): string {
  const timestamp = workspace.lastOpenedAt ?? workspace.updatedAt;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
