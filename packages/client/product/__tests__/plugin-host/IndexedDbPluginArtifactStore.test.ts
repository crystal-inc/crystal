import JSZip from 'jszip';
import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';

import { installPlugin } from '@crystal/plugin-runtime';

import {
  IndexedDbPluginArtifactStore,
  PLUGIN_ARTIFACT_DB_NAME,
  PLUGIN_ARTIFACT_STORES,
} from '@/features/plugin-host/storage/IndexedDbPluginArtifactStore';

async function packageBytes(
  version = '1.0.0',
  main = 'export default {};',
  permissions: readonly string[] = [],
  allowedOrigins: readonly string[] = [],
): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    '/manifest.json',
    JSON.stringify({
      manifestVersion: 1,
      id: 'dev.crystal.example',
      name: 'Example',
      version,
      dialect: 'universal',
      main: { path: 'main.js' },
      permissions,
      ...(allowedOrigins.length > 0 ? { network: { allowedOrigins } } : {}),
    }),
  );
  zip.file('main.js', main);
  return zip.generateAsync({ type: 'uint8array' });
}

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(PLUGIN_ARTIFACT_DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function openRaw(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(PLUGIN_ARTIFACT_DB_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function install(
  store: IndexedDbPluginArtifactStore,
  version = '1.0.0',
  main?: string,
) {
  return installPlugin({
    source: {
      kind: 'local-file',
      fileName: 'plugin.crystal-plugin',
      bytes: await packageBytes(version, main),
    },
    store,
    confirm: async () => true,
  });
}

describe('IndexedDbPluginArtifactStore', () => {
  beforeEach(deleteDatabase);

  it('persists a canonical catalogVersion 1 snapshot across adapter restarts', async () => {
    const first = new IndexedDbPluginArtifactStore();
    expect((await install(first)).ok).toBe(true);

    const restarted = new IndexedDbPluginArtifactStore();
    const listed = await restarted.listActive();
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value).toHaveLength(1);
      expect(listed.value[0]).toMatchObject({
        artifact: {
          catalogVersion: 1,
          pluginId: 'dev.crystal.example',
          version: '1.0.0',
        },
        grants: {
          pluginId: 'dev.crystal.example',
          permissions: [],
          networkOrigins: [],
        },
      });
      listed.value[0]!.artifact.packageBytes[0] = 0;
    }
    const reread = await restarted.getActive('dev.crystal.example');
    expect(reread.ok && reread.value?.artifact.packageBytes[0]).not.toBe(0);
  });

  it('rejects missing or different catalog versions without repairing storage', async () => {
    const store = new IndexedDbPluginArtifactStore();
    expect((await install(store)).ok).toBe(true);
    const db = await openRaw();
    const missingTx = db.transaction(PLUGIN_ARTIFACT_STORES.meta, 'readwrite');
    missingTx.objectStore(PLUGIN_ARTIFACT_STORES.meta).delete('catalogVersion');
    await new Promise<void>(
      (resolve) => (missingTx.oncomplete = () => resolve()),
    );
    expect(await store.listActive()).toEqual({
      ok: false,
      error: { kind: 'CatalogVersionMissing' },
    });

    const differentTx = db.transaction(
      PLUGIN_ARTIFACT_STORES.meta,
      'readwrite',
    );
    differentTx
      .objectStore(PLUGIN_ARTIFACT_STORES.meta)
      .put(2, 'catalogVersion');
    await new Promise<void>(
      (resolve) => (differentTx.oncomplete = () => resolve()),
    );
    expect(await store.listActive()).toEqual({
      ok: false,
      error: { kind: 'UnsupportedCatalogVersion', found: 2 },
    });
    db.close();
  });

  it('verifies persisted bytes against the content address before returning them', async () => {
    const store = new IndexedDbPluginArtifactStore();
    const result = await install(store);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const db = await openRaw();
    const tx = db.transaction(PLUGIN_ARTIFACT_STORES.artifacts, 'readwrite');
    const objectStore = tx.objectStore(PLUGIN_ARTIFACT_STORES.artifacts);
    const request = objectStore.get(result.artifact.digest);
    request.onsuccess = () => {
      const corrupt = request.result;
      corrupt.packageBytes[0] = 0;
      objectStore.put(corrupt, result.artifact.digest);
    };
    await new Promise<void>((resolve) => (tx.oncomplete = () => resolve()));
    db.close();
    expect(await store.getActive('dev.crystal.example')).toMatchObject({
      ok: false,
      error: { kind: 'ArtifactCorrupt', pluginId: 'dev.crystal.example' },
    });
  });

  it('atomically replaces an update, garbage-collects the old snapshot, and removes the active snapshot', async () => {
    const store = new IndexedDbPluginArtifactStore();
    const first = await install(store);
    const second = await install(
      store,
      '2.0.0',
      'export default { version: 2 };',
    );
    expect(first.ok && second.ok).toBe(true);
    const active = await store.getActive('dev.crystal.example');
    expect(active.ok && active.value?.artifact.version).toBe('2.0.0');

    const db = await openRaw();
    const countTx = db.transaction(
      PLUGIN_ARTIFACT_STORES.artifacts,
      'readonly',
    );
    const count = countTx.objectStore(PLUGIN_ARTIFACT_STORES.artifacts).count();
    await new Promise<void>(
      (resolve) => (countTx.oncomplete = () => resolve()),
    );
    expect(count.result).toBe(1);
    db.close();

    if (!second.ok) return;
    expect(
      await store.remove('dev.crystal.example', second.artifact.digest),
    ).toEqual({ ok: true, value: undefined });
    expect(await store.getActive('dev.crystal.example')).toEqual({
      ok: true,
      value: undefined,
    });
  });

  it('preserves the current snapshot when a candidate fails validation', async () => {
    const store = new IndexedDbPluginArtifactStore();
    expect((await install(store)).ok).toBe(true);
    const rejected = await installPlugin({
      source: {
        kind: 'local-file',
        fileName: 'broken.crystal-plugin',
        bytes: Uint8Array.of(1, 2, 3),
      },
      store,
      confirm: async () => true,
    });
    expect(rejected).toMatchObject({
      ok: false,
      error: { kind: 'InvalidPackage' },
    });
    const active = await store.getActive('dev.crystal.example');
    expect(active.ok && active.value?.artifact.version).toBe('1.0.0');
  });

  it('persists revocable grants bound to the active artifact digest and rejects corrupt grant state', async () => {
    const store = new IndexedDbPluginArtifactStore();
    const installed = await installPlugin({
      source: {
        kind: 'local-file',
        fileName: 'plugin.crystal-plugin',
        bytes: await packageBytes(
          '1.0.0',
          'export default {};',
          ['document.read', 'network'],
          ['https://api.example'],
        ),
      },
      store,
      confirm: async () => true,
    });
    expect(installed.ok).toBe(true);
    if (!installed.ok) return;

    const restarted = new IndexedDbPluginArtifactStore();
    const active = await restarted.getActive('dev.crystal.example');
    expect(active).toMatchObject({
      ok: true,
      value: {
        grants: {
          artifactDigest: installed.artifact.digest,
          permissions: ['document.read', 'network'],
          networkOrigins: ['https://api.example'],
        },
      },
    });
    expect(
      await restarted.updateGrants(
        {
          pluginId: 'dev.crystal.example',
          artifactDigest: installed.artifact.digest,
          permissions: [],
          networkOrigins: [],
        },
        installed.artifact.digest,
      ),
    ).toEqual({ ok: true, value: undefined });
    expect(
      await new IndexedDbPluginArtifactStore().getActive('dev.crystal.example'),
    ).toMatchObject({
      ok: true,
      value: { grants: { permissions: [], networkOrigins: [] } },
    });
    expect(
      await restarted.updateGrants(
        {
          pluginId: 'dev.crystal.example',
          artifactDigest: installed.artifact.digest,
          permissions: [],
          networkOrigins: ['https://api.example'],
        },
        installed.artifact.digest,
      ),
    ).toMatchObject({ ok: false, error: { kind: 'GrantStateCorrupt' } });

    const db = await openRaw();
    const tx = db.transaction(PLUGIN_ARTIFACT_STORES.grants, 'readwrite');
    tx.objectStore(PLUGIN_ARTIFACT_STORES.grants).put(
      {
        pluginId: 'dev.crystal.example',
        artifactDigest: installed.artifact.digest,
        permissions: ['document.write'],
        networkOrigins: [],
      },
      'dev.crystal.example',
    );
    await new Promise<void>((resolve) => (tx.oncomplete = () => resolve()));
    db.close();
    expect(await restarted.getActive('dev.crystal.example')).toEqual({
      ok: false,
      error: {
        kind: 'GrantStateCorrupt',
        pluginId: 'dev.crystal.example',
        digest: installed.artifact.digest,
      },
    });
  });

  it('matches the durable model for arbitrary install, restart, remove, and failed-validation sequences', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom('install', 'restart', 'remove', 'invalid'), {
          minLength: 1,
          maxLength: 20,
        }),
        async (events) => {
          await deleteDatabase();
          let store = new IndexedDbPluginArtifactStore();
          let expected: { version: string; digest: string } | undefined;
          let nextVersion = 1;
          for (const event of events) {
            if (event === 'install') {
              const version = `${nextVersion}.0.0`;
              nextVersion += 1;
              const result = await install(
                store,
                version,
                `export default ${nextVersion};`,
              );
              expect(result.ok).toBe(true);
              if (result.ok)
                expected = { version, digest: result.artifact.digest };
            } else if (event === 'restart') {
              store = new IndexedDbPluginArtifactStore();
            } else if (event === 'remove' && expected) {
              expect(
                await store.remove('dev.crystal.example', expected.digest),
              ).toEqual({ ok: true, value: undefined });
              expected = undefined;
            } else if (event === 'invalid') {
              const rejected = await installPlugin({
                source: {
                  kind: 'local-file',
                  fileName: 'invalid.crystal-plugin',
                  bytes: Uint8Array.of(1),
                },
                store,
                confirm: async () => true,
              });
              expect(rejected.ok).toBe(false);
            }
            const active = await store.getActive('dev.crystal.example');
            expect(active.ok).toBe(true);
            if (active.ok)
              expect(active.value?.artifact.version).toBe(expected?.version);
          }
          await deleteDatabase();
        },
      ),
      { numRuns: 20 },
    );
  });
});
