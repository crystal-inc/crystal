/**
 * Cross-tab ownership of a workspace's IndexedDB database.
 *
 * Every open `Persistence` holds a SHARED Web Lock named after its database for as long as it is
 * open; `deleteWorkspaceDatabaseIfUnused` deletes a database only while it can take the EXCLUSIVE
 * lock without waiting. A database open in any tab of this origin is therefore never deleted
 * under it, and a cleanup never waits on a tab that is using one.
 *
 * Where Web Locks are unavailable nothing is held and nothing is deleted: ownership that cannot be
 * proven is treated as "in use".
 */

const LOCK_PREFIX = 'crystal-workspace-db:';

export function workspaceDatabaseLockName(dbName: string): string {
  return LOCK_PREFIX + dbName;
}

function locks(): LockManager | null {
  return typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks
    : null;
}

/** Hold the database's shared lock until the returned release is called. */
export function holdWorkspaceDatabase(dbName: string): () => void {
  const manager = locks();
  if (!manager) return () => undefined;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  void manager
    .request(workspaceDatabaseLockName(dbName), { mode: 'shared' }, () => held)
    .catch(() => undefined);
  return release;
}

export type WorkspaceDatabaseDeletion = 'deleted' | 'in-use' | 'unsupported';

/** Delete the database unless any tab holds it open. Never waits for a holder. */
export async function deleteWorkspaceDatabaseIfUnused(
  dbName: string,
  factory: IDBFactory = indexedDB,
): Promise<WorkspaceDatabaseDeletion> {
  const manager = locks();
  if (!manager) return 'unsupported';
  return manager.request(
    workspaceDatabaseLockName(dbName),
    { mode: 'exclusive', ifAvailable: true },
    async (lock) => {
      if (!lock) return 'in-use' as const;
      return new Promise<WorkspaceDatabaseDeletion>((resolve, reject) => {
        const request = factory.deleteDatabase(dbName);
        request.onsuccess = () => resolve('deleted');
        request.onerror = () =>
          reject(request.error ?? new Error(`Could not delete ${dbName}`));
        // A connection not covered by a lock (an older build) still has it open. The deletion
        // stays queued behind it; report it as in use rather than wait.
        request.onblocked = () => resolve('in-use');
      });
    },
  );
}
