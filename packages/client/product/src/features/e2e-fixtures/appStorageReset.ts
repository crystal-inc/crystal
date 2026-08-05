export interface E2EApplicationStorageResetResult {
  readonly indexedDbDatabases: number;
  readonly cacheStorageEntries: number;
}

interface E2EApplicationStorageResetOptions {
  readonly cacheStorage?: Pick<CacheStorage, 'keys' | 'delete'>;
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () =>
      reject(request.error ?? new Error(`Failed to delete IndexedDB ${name}`));
    request.onblocked = () =>
      reject(new Error(`IndexedDB deletion was blocked for ${name}`));
  });
}

/**
 * Clear every browser-persisted value owned by an E2E application origin.
 *
 * This intentionally enumerates IndexedDB instead of maintaining a list of
 * today's database names: adding a future product cache must not silently make
 * a "fresh" E2E boot stateful. Process-resident registries are cleared by the
 * harness replacing the application context after this operation succeeds.
 */
export async function clearE2EApplicationStorage(
  options: E2EApplicationStorageResetOptions = {},
): Promise<E2EApplicationStorageResetResult> {
  localStorage.clear();
  sessionStorage.clear();

  const databases = await indexedDB.databases();
  const databaseNames = [
    ...new Set(
      databases
        .map((database) => database.name)
        .filter((name): name is string => Boolean(name)),
    ),
  ];
  await Promise.all(databaseNames.map(deleteDatabase));

  const cacheStorage = options.cacheStorage ?? globalThis.caches;
  const cacheNames = cacheStorage ? await cacheStorage.keys() : [];
  await Promise.all(cacheNames.map((name) => cacheStorage!.delete(name)));

  return {
    indexedDbDatabases: databaseNames.length,
    cacheStorageEntries: cacheNames.length,
  };
}
