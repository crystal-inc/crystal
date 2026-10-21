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

const ACQUISITION_DB_PREFIX = 'designer-acquisition-';

/**
 * The databases a workspace's stores keep BESIDE its own database, named by
 * appending a suffix to `workspaceDbName(...)`: the compact store's state and
 * its resource Y.Doc. One list, so a name built here is a name parsed here.
 */
export const WORKSPACE_STORE_DB_SUFFIXES = {
  compact: ':compact',
  compactResources: ':compact-resources',
} as const;

/**
 * The workspace and cache key an acquired (server-backed) document's database was named for, or
 * `null` for any other database. The inverse of `workspaceDbName(workspaceId, cacheKey)`, and of
 * the store databases named beside it ({@link WORKSPACE_STORE_DB_SUFFIXES}): a compact copy
 * belongs to the same session as a Yjs one, and is collected by the same rule.
 */
export function parseAcquisitionDbName(
  name: string,
): { readonly workspaceId: string; readonly cacheKey: string } | null {
  if (!name.startsWith(ACQUISITION_DB_PREFIX)) return null;
  let body = name.slice(ACQUISITION_DB_PREFIX.length);
  for (const suffix of Object.values(WORKSPACE_STORE_DB_SUFFIXES))
    if (body.endsWith(suffix)) {
      body = body.slice(0, -suffix.length);
      break;
    }
  try {
    const parsed: unknown = JSON.parse(body);
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string'
    )
      return { workspaceId: parsed[0], cacheKey: parsed[1] };
  } catch {
    // Not a name this module wrote.
  }
  return null;
}
