import {
  deleteWorkspaceDatabaseIfUnused,
  parseAcquisitionDbName,
  type WorkspaceDatabaseDeletion,
} from '@repo/workspace';
import type {
  DocumentCacheOwner,
  DocumentCacheRegistry,
} from './documentCacheRegistry';

/**
 * Delete the cached copies of server documents that belonged to a session that has ended.
 *
 * A server-backed document is cached in an IndexedDB database whose name hashes the session it
 * was opened under, so a new sign-in opens a new database and nothing ever opens the old one
 * again. Every local edit made after a document attaches is first frozen into the durable
 * outbox, so a copy holds nothing that is not either on the server or in the outbox — the copy
 * is a cache, and one of an ended session is one nothing can read. Before this, each kept a full
 * copy of its document forever (13 copies of one 95 MB file in one profile).
 *
 * A copy is deleted only when all of these hold:
 *  - its owner is a session other than the current one (endpoint, account and session);
 *  - nothing is pending in the outbox for its workspace, under any account or origin;
 *  - no tab has it open (`deleteWorkspaceDatabaseIfUnused` takes its lock without waiting).
 * A copy written before ownership was recorded is matched against the current session's own key
 * for that document; any other one is adopted under the current session and collected after it
 * ends.
 */
export interface StaleDocumentCacheDeps {
  readonly current: DocumentCacheOwner;
  readonly registry: DocumentCacheRegistry;
  /** Names of every IndexedDB database in this origin. */
  readonly databaseNames: () => Promise<readonly string[]>;
  /** The current session's key for a document opened directly (no share link). */
  readonly currentCacheKey: (workspaceId: string) => string;
  readonly hasPendingForWorkspace: (workspaceId: string) => Promise<boolean>;
  readonly deleteIfUnused?: (
    dbName: string,
  ) => Promise<WorkspaceDatabaseDeletion>;
}

export interface StaleDocumentCacheReport {
  readonly deleted: readonly string[];
  readonly kept: readonly {
    readonly dbName: string;
    readonly reason: string;
  }[];
}

const sameOwner = (left: DocumentCacheOwner, right: DocumentCacheOwner) =>
  left.endpoint === right.endpoint &&
  left.accountId === right.accountId &&
  left.sessionId === right.sessionId;

export async function collectStaleDocumentCaches(
  deps: StaleDocumentCacheDeps,
): Promise<StaleDocumentCacheReport> {
  const deleteIfUnused = deps.deleteIfUnused ?? deleteWorkspaceDatabaseIfUnused;
  const deleted: string[] = [];
  const kept: { dbName: string; reason: string }[] = [];
  const names = new Set(await deps.databaseNames());

  for (const dbName of names) {
    const parsed = parseAcquisitionDbName(dbName);
    if (!parsed) continue;
    let record = await deps.registry.get(dbName);
    if (!record) {
      record = {
        dbName,
        workspaceId: parsed.workspaceId,
        owner: deps.current,
        ...(parsed.cacheKey === deps.currentCacheKey(parsed.workspaceId)
          ? {}
          : { adopted: true as const }),
      };
      await deps.registry.record(record);
    }
    if (sameOwner(record.owner, deps.current)) {
      kept.push({ dbName, reason: 'current-session' });
      continue;
    }
    if (await deps.hasPendingForWorkspace(record.workspaceId)) {
      kept.push({ dbName, reason: 'pending-outbox' });
      continue;
    }
    const outcome = await deleteIfUnused(dbName);
    if (outcome === 'deleted') {
      await deps.registry.remove(dbName);
      deleted.push(dbName);
    } else kept.push({ dbName, reason: outcome });
  }

  // Records whose database is already gone carry nothing.
  for (const record of await deps.registry.list())
    if (!names.has(record.dbName)) await deps.registry.remove(record.dbName);

  return { deleted, kept };
}
