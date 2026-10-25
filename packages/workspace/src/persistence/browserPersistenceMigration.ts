/** Live browser authors and migration share this admission boundary across current app views. */
const owners = new Map<string, number>();
const migrating = new Set<string>();
const lockName = (database: string) =>
  `crystal-browser-persistence:${database}`;
export function registerBrowserPersistenceOwner(database: string) {
  if (migrating.has(database))
    throw new Error('Older local files are being imported');
  owners.set(database, (owners.get(database) ?? 0) + 1);
  let releaseLock!: () => void;
  let released = false;
  const held = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  let admit!: () => void;
  let lifetime: Promise<unknown> = Promise.resolve();
  const ready =
    typeof navigator !== 'undefined' && navigator.locks
      ? new Promise<void>((resolve, reject) => {
          admit = resolve;
          lifetime = navigator.locks
            .request(lockName(database), { mode: 'shared' }, async () => {
              admit();
              await held;
            })
            .catch(reject);
        })
      : Promise.resolve();
  return {
    ready,
    async release() {
      if (released) {
        await lifetime;
        return;
      }
      released = true;
      const count = (owners.get(database) ?? 1) - 1;
      if (count) owners.set(database, count);
      else owners.delete(database);
      releaseLock();
      await lifetime;
    },
  };
}
export async function withBrowserPersistenceMigration<T>(
  databases: readonly string[],
  run: () => Promise<T>,
): Promise<T> {
  const selected = [...new Set(databases)].sort();
  if (
    selected.some((database) => owners.has(database) || migrating.has(database))
  )
    throw new Error('Close open older local files before importing');
  selected.forEach((database) => migrating.add(database));
  const acquire = async (index: number): Promise<T> => {
    if (index === selected.length) return run();
    if (typeof navigator === 'undefined' || !navigator.locks)
      return acquire(index + 1);
    return navigator.locks.request(
      lockName(selected[index]!),
      { mode: 'exclusive', ifAvailable: true },
      (lock) => {
        if (!lock)
          throw new Error('Close open older local files before importing');
        return acquire(index + 1);
      },
    );
  };
  try {
    return await acquire(0);
  } finally {
    selected.forEach((database) => migrating.delete(database));
  }
}
