import type { UserId, WorkspaceId } from './types';

export const WORKSPACE_CATALOG_ROOT_KEYS = {
  identity: 'identity',
  teams: 'teams',
  projects: 'projects',
  workspaces: 'workspaces',
  visits: 'visits',
  previews: 'previews',
} as const;

/**
 * Collision-free persisted key for the composite WorkspaceVisit identity.
 * JSON tuple encoding remains unambiguous even if an ID contains punctuation.
 */
export function workspaceVisitKey(
  userId: UserId,
  workspaceId: WorkspaceId,
): string {
  return JSON.stringify([userId, workspaceId]);
}
