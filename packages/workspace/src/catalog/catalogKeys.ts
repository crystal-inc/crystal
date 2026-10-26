import type * as Y from 'yjs';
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

/**
 * The catalog's `previews` map carries two invalidation channels: a file
 * preview bumps `<workspaceId>`, a page preview of that file bumps
 * `page:<workspaceId>`. Page previews are rewritten one page at a time and do
 * not change any listing, so catalog and file-preview listeners ignore them.
 */
const PAGE_PREVIEW_INVALIDATION_PREFIX = 'page:';

export function pagePreviewInvalidationKey(workspaceId: WorkspaceId): string {
  return `${PAGE_PREVIEW_INVALIDATION_PREFIX}${workspaceId}`;
}

/** The file a page-preview invalidation key names, or null for a file-preview key. */
export function pagePreviewInvalidationWorkspace(
  key: string,
): WorkspaceId | null {
  return key.startsWith(PAGE_PREVIEW_INVALIDATION_PREFIX)
    ? (key.slice(PAGE_PREVIEW_INVALIDATION_PREFIX.length) as WorkspaceId)
    : null;
}

/** Whether an observed batch of the `previews` map only touched page previews. */
export function onlyPagePreviewInvalidations(
  events: readonly Y.YEvent<Y.AbstractType<unknown>>[],
  previews: Y.Map<unknown>,
): boolean {
  return events.every(
    (event) =>
      event.target === previews &&
      [...event.keys.keys()].every(
        (key) => pagePreviewInvalidationWorkspace(key) !== null,
      ),
  );
}
