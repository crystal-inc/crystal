import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PLUGIN_PACKAGE_LIMITS } from '@crystal/plugin-runtime';
import { PluginRegistry } from '@/features/plugin-host/plugins/registry';
import {
  IndexedDbPluginArtifactStore,
  PLUGIN_ARTIFACT_DB_NAME,
} from '@/features/plugin-host/storage/IndexedDbPluginArtifactStore';

async function packageBytes(version = '1.0.0'): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    '/manifest.json',
    JSON.stringify({
      manifestVersion: 1,
      id: 'plugin.test',
      name: 'Test plugin',
      version,
      dialect: 'universal',
      main: { path: 'main.js' },
      permissions: ['document.read'],
    }),
  );
  zip.file('main.js', 'export default {};');
  return zip.generateAsync({ type: 'uint8array' });
}

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(PLUGIN_ARTIFACT_DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

describe('PluginRegistry', () => {
  beforeEach(deleteDatabase);

  it('installs a local immutable snapshot and lists it after a registry restart', async () => {
    const store = new IndexedDbPluginArtifactStore();
    const confirm = vi.fn(async (): Promise<boolean> => true);
    const first = new PluginRegistry(store);
    expect(
      await first.installLocal(
        'test.crystal-plugin',
        await packageBytes(),
        confirm,
      ),
    ).toMatchObject({ ok: true });

    const restarted = new PluginRegistry(new IndexedDbPluginArtifactStore());
    expect(await restarted.list()).toEqual({
      ok: true,
      value: [
        {
          id: 'plugin.test',
          name: 'Test plugin',
          version: '1.0.0',
          digest: expect.stringMatching(/^[a-f0-9]{64}$/),
          dialect: 'universal',
          declaredPermissions: ['document.read'],
          grantedPermissions: ['document.read'],
          grantedNetworkOrigins: [],
          provenance: { kind: 'local-file', fileName: 'test.crystal-plugin' },
          trust: { status: 'Unverified' },
        },
      ],
    });
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('downloads HTTPS bytes through a bounded reader before installation', async () => {
    const bytes = await packageBytes();
    // `Response` only accepts a view over a plain `ArrayBuffer`; the zip helper
    // returns the wider `ArrayBufferLike` form, so copy into a narrowed view.
    const download = vi.fn(
      async () => new Response(new Uint8Array(bytes), { status: 200 }),
    );
    const registry = new PluginRegistry(
      new IndexedDbPluginArtifactStore(),
      download,
    );
    const result = await registry.installHttps(
      'https://plugins.example/test.crystal-plugin',
      async () => true,
    );
    expect(result).toMatchObject({ ok: true });
    expect(download).toHaveBeenCalledWith(
      'https://plugins.example/test.crystal-plugin',
      { redirect: 'error' },
    );
  });

  it('revokes grants through a digest-bound registry operation', async () => {
    const store = new IndexedDbPluginArtifactStore();
    const registry = new PluginRegistry(store);
    const installed = await registry.installLocal(
      'test.crystal-plugin',
      await packageBytes(),
      async () => true,
    );
    expect(installed.ok).toBe(true);
    if (!installed.ok) return;

    expect(
      await registry.updateGrants(installed.value, {
        permissions: [],
        networkOrigins: [],
      }),
    ).toEqual({
      ok: true,
      value: undefined,
    });
    expect(await store.getActive(installed.value.id)).toMatchObject({
      ok: true,
      value: { grants: { permissions: [], networkOrigins: [] } },
    });
    expect(
      await registry.updateGrants(
        { ...installed.value, digest: '0'.repeat(64) },
        { permissions: [], networkOrigins: [] },
      ),
    ).toMatchObject({
      ok: false,
      error: { cause: { kind: 'ConcurrentModification' } },
    });
  });

  it('rejects an oversized HTTPS response without replacing the active snapshot', async () => {
    const store = new IndexedDbPluginArtifactStore();
    const registry = new PluginRegistry(store);
    expect(
      await registry.installLocal(
        'test.crystal-plugin',
        await packageBytes(),
        async () => true,
      ),
    ).toMatchObject({
      ok: true,
    });
    const oversized = new Response('x', {
      headers: {
        'content-length': String(
          DEFAULT_PLUGIN_PACKAGE_LIMITS.maxArchiveBytes + 1,
        ),
      },
    });
    const updater = new PluginRegistry(store, async () => oversized);
    expect(
      await updater.installHttps(
        'https://plugins.example/update.crystal-plugin',
        async () => true,
      ),
    ).toEqual({
      ok: false,
      error: {
        kind: 'DownloadTooLarge',
        maxBytes: DEFAULT_PLUGIN_PACKAGE_LIMITS.maxArchiveBytes,
      },
    });
    expect(await registry.list()).toMatchObject({
      ok: true,
      value: [{ version: '1.0.0' }],
    });
  });
});
