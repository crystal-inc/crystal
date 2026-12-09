import {
  PLUGIN_CATALOG_VERSION,
  parsePluginPackage,
  sha256Hex,
  isPermissionName,
  type InstalledPluginArtifact,
  type PluginArtifactStore,
  type PluginArtifactStoreError,
  type PluginArtifactStoreResult,
  type PluginGrantState,
  type PluginInstallation,
} from '@crystal/plugin-runtime';

export const PLUGIN_ARTIFACT_DB_NAME = 'crystal-plugin-installations';
export const PLUGIN_ARTIFACT_STORES = Object.freeze({
  meta: 'meta',
  artifacts: 'artifacts',
  active: 'active',
  grants: 'grants',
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
      db.createObjectStore(PLUGIN_ARTIFACT_STORES.grants);
      meta.put(PLUGIN_CATALOG_VERSION, CATALOG_VERSION_KEY);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error('plugin artifact database is blocked'));
  });
}

async function catalogError(
  transaction: IDBTransaction,
): Promise<PluginArtifactStoreError | undefined> {
  const found = await requestResult(
    transaction
      .objectStore(PLUGIN_ARTIFACT_STORES.meta)
      .get(CATALOG_VERSION_KEY),
  );
  if (found === undefined) return { kind: 'CatalogVersionMissing' };
  if (found !== PLUGIN_CATALOG_VERSION) {
    return {
      kind: 'UnsupportedCatalogVersion',
      found: typeof found === 'number' ? found : -1,
    };
  }
  return undefined;
}

function storageFailure(operation: string): PluginArtifactStoreResult<never> {
  return { ok: false, error: { kind: 'StorageFailure', operation } };
}

function isUint8Array(value: unknown): value is Uint8Array {
  return (
    ArrayBuffer.isView(value) &&
    Object.prototype.toString.call(value) === '[object Uint8Array]'
  );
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
    error: {
      kind: 'ArtifactCorrupt',
      pluginId: expectedPluginId,
      digest: expectedDigest,
    },
  });
  if (!recordLooksValid(stored)) return corrupt();
  const packageBytes = stored.packageBytes.slice();
  if (stored.pluginId !== expectedPluginId || stored.digest !== expectedDigest)
    return corrupt();
  if ((await sha256Hex(packageBytes)) !== expectedDigest) return corrupt();
  const parsed = await parsePluginPackage(packageBytes);
  if (
    !parsed.ok ||
    parsed.artifact.manifest.id !== stored.pluginId ||
    parsed.artifact.manifest.version !== stored.version
  ) {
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

function verifyGrants(
  stored: unknown,
  artifact: InstalledPluginArtifact,
): PluginArtifactStoreResult<PluginGrantState> {
  const corrupt = (): PluginArtifactStoreResult<PluginGrantState> => ({
    ok: false,
    error: {
      kind: 'GrantStateCorrupt',
      pluginId: artifact.pluginId,
      digest: artifact.digest,
    },
  });
  if (typeof stored !== 'object' || stored === null) return corrupt();
  const candidate = stored as Partial<PluginGrantState>;
  if (
    candidate.pluginId !== artifact.pluginId ||
    candidate.artifactDigest !== artifact.digest ||
    !Array.isArray(candidate.permissions) ||
    !Array.isArray(candidate.networkOrigins) ||
    candidate.permissions.some(
      (permission) =>
        typeof permission !== 'string' ||
        !isPermissionName(permission) ||
        !artifact.manifest.permissions.includes(permission),
    ) ||
    candidate.networkOrigins.some(
      (origin) =>
        typeof origin !== 'string' ||
        !artifact.manifest.network?.allowedOrigins.includes(origin),
    ) ||
    (candidate.networkOrigins.length > 0 &&
      !candidate.permissions.includes('network')) ||
    new Set(candidate.permissions).size !== candidate.permissions.length ||
    new Set(candidate.networkOrigins).size !== candidate.networkOrigins.length
  ) {
    return corrupt();
  }
  return {
    ok: true,
    value: Object.freeze({
      pluginId: artifact.pluginId,
      artifactDigest: artifact.digest,
      permissions: Object.freeze([...candidate.permissions]),
      networkOrigins: Object.freeze([...candidate.networkOrigins]),
    }),
  };
}

export class IndexedDbPluginArtifactStore implements PluginArtifactStore {
  async getActive(
    pluginId: string,
  ): Promise<PluginArtifactStoreResult<PluginInstallation | undefined>> {
    let db: IDBDatabase | undefined;
    try {
      db = await openDatabase();
      const transaction = db.transaction(
        [
          PLUGIN_ARTIFACT_STORES.meta,
          PLUGIN_ARTIFACT_STORES.active,
          PLUGIN_ARTIFACT_STORES.artifacts,
          PLUGIN_ARTIFACT_STORES.grants,
        ],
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
      const stored = await requestResult<unknown>(
        transaction.objectStore(PLUGIN_ARTIFACT_STORES.artifacts).get(digest),
      );
      const storedGrants = await requestResult<unknown>(
        transaction.objectStore(PLUGIN_ARTIFACT_STORES.grants).get(pluginId),
      );
      await done;
      const artifact = await verifyArtifact(stored, pluginId, digest);
      if (!artifact.ok) return artifact;
      const grants = verifyGrants(storedGrants, artifact.value);
      if (!grants.ok) return grants;
      return {
        ok: true,
        value: Object.freeze({
          artifact: artifact.value,
          grants: grants.value,
        }),
      };
    } catch {
      return storageFailure('getActive');
    } finally {
      db?.close();
    }
  }

  async listActive(): Promise<
    PluginArtifactStoreResult<readonly PluginInstallation[]>
  > {
    let db: IDBDatabase | undefined;
    try {
      db = await openDatabase();
      const transaction = db.transaction(
        [
          PLUGIN_ARTIFACT_STORES.meta,
          PLUGIN_ARTIFACT_STORES.active,
          PLUGIN_ARTIFACT_STORES.artifacts,
          PLUGIN_ARTIFACT_STORES.grants,
        ],
        'readonly',
      );
      const done = transactionDone(transaction);
      const versionError = await catalogError(transaction);
      if (versionError) {
        await done;
        return { ok: false, error: versionError };
      }
      const activeStore = transaction.objectStore(
        PLUGIN_ARTIFACT_STORES.active,
      );
      const pluginIds = (await requestResult(activeStore.getAllKeys())).map(
        String,
      );
      const digests = (await requestResult<string[]>(activeStore.getAll())).map(
        String,
      );
      const artifactStore = transaction.objectStore(
        PLUGIN_ARTIFACT_STORES.artifacts,
      );
      const grantStore = transaction.objectStore(PLUGIN_ARTIFACT_STORES.grants);
      const records: unknown[] = [];
      const grantRecords: unknown[] = [];
      for (const digest of digests)
        records.push(await requestResult(artifactStore.get(digest)));
      for (const pluginId of pluginIds)
        grantRecords.push(await requestResult(grantStore.get(pluginId)));
      await done;
      const verified: PluginInstallation[] = [];
      for (let index = 0; index < pluginIds.length; index += 1) {
        const artifact = await verifyArtifact(
          records[index],
          pluginIds[index]!,
          digests[index]!,
        );
        if (!artifact.ok) return artifact;
        const grants = verifyGrants(grantRecords[index], artifact.value);
        if (!grants.ok) return grants;
        verified.push(
          Object.freeze({ artifact: artifact.value, grants: grants.value }),
        );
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
    grants: PluginGrantState,
    expectedActiveDigest: string | undefined,
  ): Promise<PluginArtifactStoreResult<void>> {
    const verified = await verifyArtifact(
      artifact,
      artifact.pluginId,
      artifact.digest,
    );
    if (!verified.ok) return verified;
    const verifiedGrants = verifyGrants(grants, verified.value);
    if (!verifiedGrants.ok) return verifiedGrants;
    let db: IDBDatabase | undefined;
    try {
      db = await openDatabase();
      const transaction = db.transaction(
        [
          PLUGIN_ARTIFACT_STORES.meta,
          PLUGIN_ARTIFACT_STORES.active,
          PLUGIN_ARTIFACT_STORES.artifacts,
          PLUGIN_ARTIFACT_STORES.grants,
        ],
        'readwrite',
      );
      const done = transactionDone(transaction);
      const versionError = await catalogError(transaction);
      if (versionError) {
        transaction.abort();
        await done.catch(() => undefined);
        return { ok: false, error: versionError };
      }
      const activeStore = transaction.objectStore(
        PLUGIN_ARTIFACT_STORES.active,
      );
      const currentDigest = await requestResult<string | undefined>(
        activeStore.get(artifact.pluginId),
      );
      if (currentDigest !== expectedActiveDigest) {
        transaction.abort();
        await done.catch(() => undefined);
        return { ok: false, error: { kind: 'ConcurrentModification' } };
      }
      const artifactStore = transaction.objectStore(
        PLUGIN_ARTIFACT_STORES.artifacts,
      );
      artifactStore.put(verified.value, artifact.digest);
      activeStore.put(artifact.digest, artifact.pluginId);
      transaction
        .objectStore(PLUGIN_ARTIFACT_STORES.grants)
        .put(verifiedGrants.value, artifact.pluginId);
      if (currentDigest !== undefined && currentDigest !== artifact.digest)
        artifactStore.delete(currentDigest);
      await done;
      return { ok: true, value: undefined };
    } catch {
      return storageFailure('activate');
    } finally {
      db?.close();
    }
  }

  async updateGrants(
    grants: PluginGrantState,
    expectedActiveDigest: string,
  ): Promise<PluginArtifactStoreResult<void>> {
    const active = await this.getActive(grants.pluginId);
    if (!active.ok) return active;
    if (
      !active.value ||
      active.value.artifact.digest !== expectedActiveDigest
    ) {
      return { ok: false, error: { kind: 'ConcurrentModification' } };
    }
    const verified = verifyGrants(grants, active.value.artifact);
    if (!verified.ok) return verified;
    let db: IDBDatabase | undefined;
    try {
      db = await openDatabase();
      const transaction = db.transaction(
        [
          PLUGIN_ARTIFACT_STORES.meta,
          PLUGIN_ARTIFACT_STORES.active,
          PLUGIN_ARTIFACT_STORES.grants,
        ],
        'readwrite',
      );
      const done = transactionDone(transaction);
      const versionError = await catalogError(transaction);
      if (versionError) {
        transaction.abort();
        await done.catch(() => undefined);
        return { ok: false, error: versionError };
      }
      const currentDigest = await requestResult<string | undefined>(
        transaction
          .objectStore(PLUGIN_ARTIFACT_STORES.active)
          .get(grants.pluginId),
      );
      if (currentDigest !== expectedActiveDigest) {
        transaction.abort();
        await done.catch(() => undefined);
        return { ok: false, error: { kind: 'ConcurrentModification' } };
      }
      transaction
        .objectStore(PLUGIN_ARTIFACT_STORES.grants)
        .put(verified.value, grants.pluginId);
      await done;
      return { ok: true, value: undefined };
    } catch {
      return storageFailure('updateGrants');
    } finally {
      db?.close();
    }
  }

  async remove(
    pluginId: string,
    expectedActiveDigest: string,
  ): Promise<PluginArtifactStoreResult<void>> {
    let db: IDBDatabase | undefined;
    try {
      db = await openDatabase();
      const transaction = db.transaction(
        [
          PLUGIN_ARTIFACT_STORES.meta,
          PLUGIN_ARTIFACT_STORES.active,
          PLUGIN_ARTIFACT_STORES.artifacts,
          PLUGIN_ARTIFACT_STORES.grants,
        ],
        'readwrite',
      );
      const done = transactionDone(transaction);
      const versionError = await catalogError(transaction);
      if (versionError) {
        transaction.abort();
        await done.catch(() => undefined);
        return { ok: false, error: versionError };
      }
      const activeStore = transaction.objectStore(
        PLUGIN_ARTIFACT_STORES.active,
      );
      const currentDigest = await requestResult<string | undefined>(
        activeStore.get(pluginId),
      );
      if (currentDigest !== expectedActiveDigest) {
        transaction.abort();
        await done.catch(() => undefined);
        return { ok: false, error: { kind: 'ConcurrentModification' } };
      }
      activeStore.delete(pluginId);
      transaction
        .objectStore(PLUGIN_ARTIFACT_STORES.artifacts)
        .delete(expectedActiveDigest);
      transaction.objectStore(PLUGIN_ARTIFACT_STORES.grants).delete(pluginId);
      await done;
      return { ok: true, value: undefined };
    } catch {
      return storageFailure('remove');
    } finally {
      db?.close();
    }
  }
}
