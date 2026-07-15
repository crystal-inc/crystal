import {
  PLUGIN_CATALOG_VERSION,
  parsePluginPackage,
  sha256Hex,
  type InstalledPluginArtifact,
  type PluginArtifactStore,
  type PluginArtifactStoreError,
  type PluginArtifactStoreResult,
} from '@glaze/plugin-runtime';

export const PLUGIN_ARTIFACT_DB_NAME = 'glaze-plugin-artifacts';
export const PLUGIN_ARTIFACT_STORES = Object.freeze({
  meta: 'meta',
  artifacts: 'artifacts',
  active: 'active',
});

const DATABASE_VERSION = 1;
const CATALOG_VERSION_KEY = 'catalogVersion';

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(PLUGIN_ARTIFACT_DB_NAME, DATABASE_VERSION);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion !== 0) {
        request.transaction?.abort();
        return;
      }
      const db = request.result;
      const meta = db.createObjectStore(PLUGIN_ARTIFACT_STORES.meta);
      db.createObjectStore(PLUGIN_ARTIFACT_STORES.artifacts);
      db.createObjectStore(PLUGIN_ARTIFACT_STORES.active);
      meta.put(PLUGIN_CATALOG_VERSION, CATALOG_VERSION_KEY);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('plugin artifact database is blocked'));
  });
}

async function catalogError(transaction: IDBTransaction): Promise<PluginArtifactStoreError | undefined> {
  const found = await requestResult(transaction.objectStore(PLUGIN_ARTIFACT_STORES.meta).get(CATALOG_VERSION_KEY));
  if (found === undefined) return { kind: 'CatalogVersionMissing' };
  if (found !== PLUGIN_CATALOG_VERSION) {
    return { kind: 'UnsupportedCatalogVersion', found: typeof found === 'number' ? found : -1 };
  }
  return undefined;
}

function storageFailure(operation: string): PluginArtifactStoreResult<never> {
  return { ok: false, error: { kind: 'StorageFailure', operation } };
}

function isUint8Array(value: unknown): value is Uint8Array {
  return ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]';
}

function recordLooksValid(value: unknown): value is InstalledPluginArtifact {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<InstalledPluginArtifact>;
  return (
    candidate.catalogVersion === PLUGIN_CATALOG_VERSION &&
    typeof candidate.pluginId === 'string' &&
    typeof candidate.version === 'string' &&
    typeof candidate.digest === 'string' &&
    isUint8Array(candidate.packageBytes) &&
    typeof candidate.provenance === 'object' &&
    candidate.provenance !== null &&
    candidate.trust?.status === 'Unverified'
  );
}

async function verifyArtifact(
  stored: unknown,
  expectedPluginId: string,
  expectedDigest: string,
): Promise<PluginArtifactStoreResult<InstalledPluginArtifact>> {
  const corrupt = (): PluginArtifactStoreResult<InstalledPluginArtifact> => ({
    ok: false,
    error: { kind: 'ArtifactCorrupt', pluginId: expectedPluginId, digest: expectedDigest },
  });
  if (!recordLooksValid(stored)) return corrupt();
  const packageBytes = stored.packageBytes.slice();
  if (stored.pluginId !== expectedPluginId || stored.digest !== expectedDigest) return corrupt();
  if ((await sha256Hex(packageBytes)) !== expectedDigest) return corrupt();
  const parsed = await parsePluginPackage(packageBytes);
  if (!parsed.ok || parsed.artifact.manifest.id !== stored.pluginId || parsed.artifact.manifest.version !== stored.version) {
    return corrupt();
  }
  const provenance = Object.freeze({ ...stored.provenance });
  return {
    ok: true,
    value: Object.freeze({
      catalogVersion: PLUGIN_CATALOG_VERSION,
      pluginId: stored.pluginId,
      version: stored.version,
      digest: stored.digest,
      manifest: parsed.artifact.manifest,
      packageBytes,
      provenance,
      trust: Object.freeze({ status: 'Unverified' as const }),
    }),
  };
}

export class IndexedDbPluginArtifactStore implements PluginArtifactStore {
  async getActive(pluginId: string): Promise<PluginArtifactStoreResult<InstalledPluginArtifact | undefined>> {
    let db: IDBDatabase | undefined;
    try {
      db = await openDatabase();
      const transaction = db.transaction(
        [PLUGIN_ARTIFACT_STORES.meta, PLUGIN_ARTIFACT_STORES.active, PLUGIN_ARTIFACT_STORES.artifacts],
        'readonly',
      );
      const done = transactionDone(transaction);
      const versionError = await catalogError(transaction);
      if (versionError) {
        await done;
        return { ok: false, error: versionError };
      }
      const digest = await requestResult<string | undefined>(
        transaction.objectStore(PLUGIN_ARTIFACT_STORES.active).get(pluginId),
      );
      if (digest === undefined) {
        await done;
        return { ok: true, value: undefined };
      }
      const stored = await requestResult<unknown>(transaction.objectStore(PLUGIN_ARTIFACT_STORES.artifacts).get(digest));
      await done;
      return verifyArtifact(stored, pluginId, digest);
    } catch {
      return storageFailure('getActive');
    } finally {
      db?.close();
    }
  }

  async listActive(): Promise<PluginArtifactStoreResult<readonly InstalledPluginArtifact[]>> {
    let db: IDBDatabase | undefined;
    try {
      db = await openDatabase();
      const transaction = db.transaction(
        [PLUGIN_ARTIFACT_STORES.meta, PLUGIN_ARTIFACT_STORES.active, PLUGIN_ARTIFACT_STORES.artifacts],
        'readonly',
      );
      const done = transactionDone(transaction);
      const versionError = await catalogError(transaction);
      if (versionError) {
        await done;
        return { ok: false, error: versionError };
      }
      const activeStore = transaction.objectStore(PLUGIN_ARTIFACT_STORES.active);
      const pluginIds = (await requestResult(activeStore.getAllKeys())).map(String);
      const digests = (await requestResult<string[]>(activeStore.getAll())).map(String);
      const artifactStore = transaction.objectStore(PLUGIN_ARTIFACT_STORES.artifacts);
      const records: unknown[] = [];
      for (const digest of digests) records.push(await requestResult(artifactStore.get(digest)));
      await done;
      const verified: InstalledPluginArtifact[] = [];
      for (let index = 0; index < pluginIds.length; index += 1) {
        const result = await verifyArtifact(records[index], pluginIds[index]!, digests[index]!);
        if (!result.ok) return result;
        verified.push(result.value);
      }
      return { ok: true, value: Object.freeze(verified) };
    } catch {
      return storageFailure('listActive');
    } finally {
      db?.close();
    }
  }

  async activate(
    artifact: InstalledPluginArtifact,
    expectedActiveDigest: string | undefined,
  ): Promise<PluginArtifactStoreResult<void>> {
    const verified = await verifyArtifact(artifact, artifact.pluginId, artifact.digest);
    if (!verified.ok) return verified;
    let db: IDBDatabase | undefined;
    try {
      db = await openDatabase();
      const transaction = db.transaction(
        [PLUGIN_ARTIFACT_STORES.meta, PLUGIN_ARTIFACT_STORES.active, PLUGIN_ARTIFACT_STORES.artifacts],
        'readwrite',
      );
      const done = transactionDone(transaction);
      const versionError = await catalogError(transaction);
      if (versionError) {
        transaction.abort();
        await done.catch(() => undefined);
        return { ok: false, error: versionError };
      }
      const activeStore = transaction.objectStore(PLUGIN_ARTIFACT_STORES.active);
      const currentDigest = await requestResult<string | undefined>(activeStore.get(artifact.pluginId));
      if (currentDigest !== expectedActiveDigest) {
        transaction.abort();
        await done.catch(() => undefined);
        return { ok: false, error: { kind: 'ConcurrentModification' } };
      }
      const artifactStore = transaction.objectStore(PLUGIN_ARTIFACT_STORES.artifacts);
      artifactStore.put(verified.value, artifact.digest);
      activeStore.put(artifact.digest, artifact.pluginId);
      if (currentDigest !== undefined && currentDigest !== artifact.digest) artifactStore.delete(currentDigest);
      await done;
      return { ok: true, value: undefined };
    } catch {
      return storageFailure('activate');
    } finally {
      db?.close();
    }
  }

  async remove(pluginId: string, expectedActiveDigest: string): Promise<PluginArtifactStoreResult<void>> {
    let db: IDBDatabase | undefined;
    try {
      db = await openDatabase();
      const transaction = db.transaction(
        [PLUGIN_ARTIFACT_STORES.meta, PLUGIN_ARTIFACT_STORES.active, PLUGIN_ARTIFACT_STORES.artifacts],
        'readwrite',
      );
      const done = transactionDone(transaction);
      const versionError = await catalogError(transaction);
      if (versionError) {
        transaction.abort();
        await done.catch(() => undefined);
        return { ok: false, error: versionError };
      }
      const activeStore = transaction.objectStore(PLUGIN_ARTIFACT_STORES.active);
      const currentDigest = await requestResult<string | undefined>(activeStore.get(pluginId));
      if (currentDigest !== expectedActiveDigest) {
        transaction.abort();
        await done.catch(() => undefined);
        return { ok: false, error: { kind: 'ConcurrentModification' } };
      }
      activeStore.delete(pluginId);
      transaction.objectStore(PLUGIN_ARTIFACT_STORES.artifacts).delete(expectedActiveDigest);
      await done;
      return { ok: true, value: undefined };
    } catch {
      return storageFailure('remove');
    } finally {
      db?.close();
    }
  }
}
