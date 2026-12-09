import { strToU8, zipSync } from 'fflate';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { sha256Hex } from '../../src/package/digest';
import type {
  InstalledPluginArtifact,
  PluginArtifactStore,
  PluginArtifactStoreResult,
  PluginGrantState,
  PluginInstallation,
} from '../../src/install/PluginArtifactStore';
import { installPlugin } from '../../src/install/installPlugin';
import { PluginLifecycle } from '../../src/install/PluginLifecycle';

function packageBytes(
  overrides: Record<string, unknown> = {},
  main = 'export default {};',
): Uint8Array {
  return zipSync({
    '/manifest.json': strToU8(
      JSON.stringify({
        manifestVersion: 1,
        id: 'dev.crystal.example',
        name: 'Example',
        version: '1.0.0',
        dialect: 'universal',
        main: { path: 'main.js' },
        permissions: [],
        ...overrides,
      }),
    ),
    'main.js': strToU8(main),
  });
}

class FakeStore implements PluginArtifactStore {
  active = new Map<string, PluginInstallation>();
  writes = 0;
  failure: PluginArtifactStoreResult<void> | undefined;

  async getActive(
    pluginId: string,
  ): Promise<PluginArtifactStoreResult<PluginInstallation | undefined>> {
    const value = this.active.get(pluginId);
    return {
      ok: true,
      value: value
        ? {
            artifact: {
              ...value.artifact,
              packageBytes: value.artifact.packageBytes.slice(),
            },
            grants: { ...value.grants },
          }
        : undefined,
    };
  }

  async listActive(): Promise<
    PluginArtifactStoreResult<readonly PluginInstallation[]>
  > {
    return { ok: true, value: [...this.active.values()] };
  }

  async activate(
    artifact: InstalledPluginArtifact,
    grants: PluginGrantState,
    expectedActiveDigest: string | undefined,
  ): Promise<PluginArtifactStoreResult<void>> {
    if (this.failure) return this.failure;
    const current = this.active.get(artifact.pluginId);
    if (current?.artifact.digest !== expectedActiveDigest) {
      return { ok: false, error: { kind: 'ConcurrentModification' } };
    }
    this.writes += 1;
    this.active.set(artifact.pluginId, {
      artifact: { ...artifact, packageBytes: artifact.packageBytes.slice() },
      grants: { ...grants },
    });
    return { ok: true, value: undefined };
  }

  async updateGrants(
    grants: PluginGrantState,
    expectedActiveDigest: string,
  ): Promise<PluginArtifactStoreResult<void>> {
    const current = this.active.get(grants.pluginId);
    if (current?.artifact.digest !== expectedActiveDigest) {
      return { ok: false, error: { kind: 'ConcurrentModification' } };
    }
    this.active.set(grants.pluginId, {
      artifact: current.artifact,
      grants: { ...grants },
    });
    return { ok: true, value: undefined };
  }

  async remove(
    pluginId: string,
    expectedActiveDigest: string,
  ): Promise<PluginArtifactStoreResult<void>> {
    if (this.active.get(pluginId)?.artifact.digest !== expectedActiveDigest) {
      return { ok: false, error: { kind: 'ConcurrentModification' } };
    }
    this.active.delete(pluginId);
    return { ok: true, value: undefined };
  }
}

const approve = async () => true;

describe('installPlugin', () => {
  it('validates, confirms, persists, and activates exact local bytes as Unverified', async () => {
    const store = new FakeStore();
    const bytes = packageBytes();
    const result = await installPlugin({
      source: { kind: 'local-file', fileName: 'example.crystal-plugin', bytes },
      store,
      confirm: approve,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.status).toBe('installed');
      expect(result.artifact.digest).toBe(await sha256Hex(bytes));
      expect(result.artifact.trust).toEqual({ status: 'Unverified' });
      expect(result.artifact.catalogVersion).toBe(1);
    }
    bytes[0] = 0;
    expect(
      store.active.get('dev.crystal.example')?.artifact.packageBytes[0],
    ).not.toBe(0);
  });

  it('accepts only explicit HTTPS download bytes and never loads from provenance', async () => {
    const store = new FakeStore();
    const result = await installPlugin({
      source: {
        kind: 'https-download',
        sourceUrl: 'https://plugins.example/example.crystal-plugin',
        bytes: packageBytes(),
      },
      store,
      confirm: approve,
    });
    expect(result.ok).toBe(true);
    expect(
      store.active.get('dev.crystal.example')?.artifact.provenance,
    ).toEqual({
      kind: 'https-download',
      sourceUrl: 'https://plugins.example/example.crystal-plugin',
    });
    const rejected = await installPlugin({
      source: {
        kind: 'https-download',
        sourceUrl: 'http://plugins.example/plugin',
        bytes: packageBytes(),
      },
      store: new FakeStore(),
      confirm: approve,
    });
    expect(rejected).toMatchObject({
      ok: false,
      error: { kind: 'InvalidInstallSource' },
    });
  });

  it('rejects expected-digest and manifest-integrity mismatches without storage changes', async () => {
    const digestStore = new FakeStore();
    const digestResult = await installPlugin({
      source: {
        kind: 'local-file',
        fileName: 'example.crystal-plugin',
        bytes: packageBytes(),
      },
      expectedDigest: '0'.repeat(64),
      store: digestStore,
      confirm: approve,
    });
    expect(digestResult).toMatchObject({
      ok: false,
      error: { kind: 'DigestMismatch' },
    });
    expect(digestStore.writes).toBe(0);

    const integrityStore = new FakeStore();
    const integrityResult = await installPlugin({
      source: {
        kind: 'local-file',
        fileName: 'example.crystal-plugin',
        bytes: packageBytes({
          integrity: {
            algorithm: 'sha256',
            files: { 'main.js': '0'.repeat(64) },
          },
        }),
      },
      store: integrityStore,
      confirm: approve,
    });
    expect(integrityResult).toMatchObject({
      ok: false,
      error: { kind: 'IntegrityMismatch', path: 'main.js' },
    });
    expect(integrityStore.writes).toBe(0);
  });

  it('accepts an integrity map that covers every non-manifest artifact file', async () => {
    const main = 'export default {};';
    const digest = await sha256Hex(strToU8(main));
    const store = new FakeStore();
    const result = await installPlugin({
      source: {
        kind: 'local-file',
        fileName: 'verified-by-author.crystal-plugin',
        bytes: packageBytes(
          { integrity: { algorithm: 'sha256', files: { 'main.js': digest } } },
          main,
        ),
      },
      store,
      confirm: approve,
    });
    expect(result.ok).toBe(true);
  });

  it('is idempotent for the same digest and rejects same-version different content', async () => {
    const store = new FakeStore();
    const input = {
      source: {
        kind: 'local-file' as const,
        fileName: 'example.crystal-plugin',
        bytes: packageBytes(),
      },
      store,
      confirm: approve,
    };
    expect((await installPlugin(input)).ok).toBe(true);
    const again = await installPlugin(input);
    expect(again).toMatchObject({ ok: true, status: 'already-installed' });
    expect(store.writes).toBe(1);

    const collision = await installPlugin({
      ...input,
      source: { ...input.source, bytes: packageBytes({}, 'different code') },
    });
    expect(collision).toMatchObject({
      ok: false,
      error: { kind: 'SameVersionDifferentContent' },
    });
    expect(store.writes).toBe(1);
  });

  it('computes a permission delta and preserves the current install on decline or storage failure', async () => {
    const store = new FakeStore();
    await installPlugin({
      source: {
        kind: 'local-file',
        fileName: 'v1.crystal-plugin',
        bytes: packageBytes(),
      },
      store,
      confirm: approve,
    });
    let observedDelta: readonly string[] = [];
    const declined = await installPlugin({
      source: {
        kind: 'local-file',
        fileName: 'v2.crystal-plugin',
        bytes: packageBytes({
          version: '2.0.0',
          permissions: ['document.read'],
        }),
      },
      store,
      confirm: async (request) => {
        observedDelta = request.addedPermissions;
        return false;
      },
    });
    expect(observedDelta).toEqual(['document.read']);
    expect(declined).toMatchObject({
      ok: false,
      error: { kind: 'UserDeclined' },
    });
    expect(store.active.get('dev.crystal.example')?.artifact.version).toBe(
      '1.0.0',
    );

    store.failure = {
      ok: false,
      error: { kind: 'StorageFailure', operation: 'activate' },
    };
    const failed = await installPlugin({
      source: {
        kind: 'local-file',
        fileName: 'v2.crystal-plugin',
        bytes: packageBytes({ version: '2.0.0' }),
      },
      store,
      confirm: approve,
    });
    expect(failed).toMatchObject({ ok: false, error: { kind: 'StoreError' } });
    expect(store.active.get('dev.crystal.example')?.artifact.version).toBe(
      '1.0.0',
    );
  });

  it('preserves revoked grants across updates while granting newly confirmed capabilities', async () => {
    const store = new FakeStore();
    const first = await installPlugin({
      source: {
        kind: 'local-file',
        fileName: 'v1.crystal-plugin',
        bytes: packageBytes({
          permissions: ['document.read', 'network'],
          network: {
            allowedOrigins: ['https://kept.example', 'https://revoked.example'],
          },
        }),
      },
      store,
      confirm: approve,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(
      await store.updateGrants(
        {
          pluginId: first.artifact.pluginId,
          artifactDigest: first.artifact.digest,
          permissions: ['network'],
          networkOrigins: ['https://kept.example'],
        },
        first.artifact.digest,
      ),
    ).toEqual({ ok: true, value: undefined });

    let addedNetworkOrigins: readonly string[] = [];
    const updated = await installPlugin({
      source: {
        kind: 'local-file',
        fileName: 'v2.crystal-plugin',
        bytes: packageBytes({
          version: '2.0.0',
          permissions: ['document.read', 'document.write', 'network'],
          network: {
            allowedOrigins: [
              'https://kept.example',
              'https://revoked.example',
              'https://new.example',
            ],
          },
        }),
      },
      store,
      confirm: async (request) => {
        addedNetworkOrigins = request.addedNetworkOrigins;
        return true;
      },
    });
    expect(updated.ok).toBe(true);
    expect(addedNetworkOrigins).toEqual(['https://new.example']);
    expect(store.active.get('dev.crystal.example')?.grants).toMatchObject({
      permissions: ['document.write', 'network'],
      networkOrigins: ['https://kept.example', 'https://new.example'],
    });
  });

  it('propagates typed missing/different catalog failures without attempting a write', async () => {
    for (const error of [
      { kind: 'CatalogVersionMissing' as const },
      { kind: 'UnsupportedCatalogVersion' as const, found: 2 },
    ]) {
      const store = new FakeStore();
      store.getActive = async () => ({ ok: false, error });
      const result = await installPlugin({
        source: {
          kind: 'local-file',
          fileName: 'plugin.crystal-plugin',
          bytes: packageBytes(),
        },
        store,
        confirm: approve,
      });
      expect(result).toMatchObject({
        ok: false,
        error: { kind: 'StoreError', cause: error },
      });
      expect(store.writes).toBe(0);
    }
  });
});

describe('PluginLifecycle', () => {
  it('implements the exact install and execution lifecycle', () => {
    const lifecycle = new PluginLifecycle();
    for (const state of [
      'validating',
      'installed',
      'starting',
      'running',
      'stopping',
      'installed',
    ] as const) {
      expect(lifecycle.transition(state)).toEqual({ ok: true, state });
    }
    expect(lifecycle.transition('uninstalled')).toEqual({
      ok: true,
      state: 'uninstalled',
    });
    expect(lifecycle.transition('running')).toMatchObject({
      ok: false,
      error: { kind: 'InvalidLifecycleTransition' },
    });
  });

  it('keeps every arbitrary transition sequence total and in the declared state set', () => {
    const states = [
      'uninstalled',
      'validating',
      'installed',
      'starting',
      'running',
      'stopping',
      'failed',
      'crashed',
    ] as const;
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...states), { maxLength: 100 }),
        (events) => {
          const lifecycle = new PluginLifecycle();
          for (const event of events) lifecycle.transition(event);
          expect(states).toContain(lifecycle.state);
        },
      ),
    );
  });
});
