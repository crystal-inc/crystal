import type { WorkspaceSummary } from '@repo/workspace';

/** When this person last opened a file, or when it last changed if they never have. */
export const lastUsedAt = (workspace: WorkspaceSummary): number =>
  workspace.lastOpenedAt ?? workspace.updatedAt;

/** Files in the order a person looks for them, by the date their cards show. */
export const lastUsedFirst = (
  workspaces: readonly WorkspaceSummary[],
): WorkspaceSummary[] =>
  [...workspaces].sort((left, right) => lastUsedAt(right) - lastUsedAt(left));
