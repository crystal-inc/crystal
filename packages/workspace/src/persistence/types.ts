/**
 * Shared persistence contracts for `@repo/workspace`: the provider/factory
 * interfaces the `WorkspaceDoc` binds against, the typed failure it raises, and
 * the canonical IndexedDB database-name derivation. Kept separate from the
 * concrete `Persistence` (y-indexeddb) adapter so the lifecycle root can depend
 * on the CONTRACT without pulling in the implementation.
 */

import type * as Y from 'yjs';

export interface WorkspacePersistenceProvider {
  whenSynced(): Promise<void>;
  destroy(): Promise<void>;
}

export type WorkspacePersistenceFactory = (
  dbName: string,
  doc: Y.Doc,
) => WorkspacePersistenceProvider;

export class WorkspacePersistenceError extends Error {
  readonly code = 'WorkspacePersistenceFailed' as const;
  readonly stage: 'construction' | 'synchronization';
  readonly cause: unknown;

  constructor(stage: 'construction' | 'synchronization', cause: unknown) {
    super(`Workspace persistence ${stage} failed`);
    this.name = 'WorkspacePersistenceError';
    this.stage = stage;
    this.cause = cause;
  }
}

/**
 * Canonical IndexedDB database name for a workspace id. Centralised so web
 * consumers that need to directly drop the db (e.g. "delete workspace" UX)
 * don't duplicate the naming convention.
 */
export function workspaceDbName(
  workspaceId: string,
  cacheKey?: string,
): string {
  return cacheKey === undefined
    ? `designer-workspace-${workspaceId}`
    : `designer-acquisition-${JSON.stringify([workspaceId, cacheKey])}`;
}
