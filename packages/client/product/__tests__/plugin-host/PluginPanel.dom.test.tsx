import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import {
  installPlugin,
  type PluginVm,
  type PluginVmSession,
} from '@crystal/plugin-runtime';
import { usePluginHostStore } from '@/features/plugin-host/core/pluginHostStore';
import {
  IndexedDbPluginArtifactStore,
  PLUGIN_ARTIFACT_DB_NAME,
} from '@/features/plugin-host/storage/IndexedDbPluginArtifactStore';
import { PluginsView } from '@/features/plugin-host/ui/PluginsView';
import { PluginPanel } from '@/features/plugin-host/ui/PluginPanel';
import { PluginRegistry } from '@/features/plugin-host/plugins/registry';
import { renderWithDoc } from '../_test-utils';

async function packageBytes(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    '/manifest.json',
    JSON.stringify({
      manifestVersion: 1,
      id: 'plugin.test',
      name: 'Test plugin',
      version: '1.0.0',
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

async function installFixture(): Promise<void> {
  const result = await installPlugin({
    source: {
      kind: 'local-file',
      fileName: 'test.crystal-plugin',
      bytes: await packageBytes(),
    },
    store: new IndexedDbPluginArtifactStore(),
    confirm: async () => true,
  });
  expect(result.ok).toBe(true);
  const stored = await new IndexedDbPluginArtifactStore().listActive();
  expect(
    stored.ok
      ? stored.value[0]?.artifact.pluginId
      : JSON.stringify(stored.error),
  ).toBe('plugin.test');
}

beforeEach(async () => {
  await deleteDatabase();
  usePluginHostStore.getState().reset();
});

afterEach(() => {
  cleanup();
  usePluginHostStore.getState().reset();
});

describe('PluginPanel', () => {
  it('loads the durable installed catalog when the panel mounts', async () => {
    await installFixture();
    await renderWithDoc(<PluginsView />);

    expect(await screen.findByText('Test plugin')).not.toBeNull();
    expect(screen.getByText('1.0.0')).not.toBeNull();
    expect(screen.queryByText(/sample/i)).toBeNull();
  });

  it('fails closed when the sandbox runtime prerequisites are unavailable', async () => {
    await installFixture();
    const { user } = await renderWithDoc(<PluginsView />);

    await user.click(
      await screen.findByRole('button', { name: 'Run Test plugin' }),
    );

    expect((await screen.findByRole('status')).textContent).toMatch(
      /runtime is unavailable/i,
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTitle('Plugin UI')).toBeNull();
  });

  it('removes an installed snapshot from both the panel and durable catalog', async () => {
    await installFixture();
    const { user } = await renderWithDoc(<PluginsView />);

    await user.click(
      await screen.findByRole('button', { name: 'Remove Test plugin' }),
    );

    await waitFor(() => expect(screen.queryByText('Test plugin')).toBeNull());
    expect(await new IndexedDbPluginArtifactStore().listActive()).toEqual({
      ok: true,
      value: [],
    });
  });

  it('lets the user revoke every persisted grant from an installed plugin', async () => {
    await installFixture();
    const { user } = await renderWithDoc(<PluginsView />);

    await user.click(
      await screen.findByRole('button', {
        name: 'Revoke access for Test plugin',
      }),
    );

    await waitFor(async () => {
      const active = await new IndexedDbPluginArtifactStore().getActive(
        'plugin.test',
      );
      expect(active).toMatchObject({
        ok: true,
        value: { grants: { permissions: [], networkOrigins: [] } },
      });
    });
    expect(await screen.findByText('Access revoked')).not.toBeNull();
  });

  it('fully stops an in-flight launch before persisting revocation', async () => {
    await installFixture();
    const store = new IndexedDbPluginArtifactStore();
    let resolveStart!: (session: PluginVmSession) => void;
    const started = new Promise<PluginVmSession>((resolve) => {
      resolveStart = resolve;
    });
    const stop = vi.fn(async () => undefined);
    const vm: PluginVm = {
      start: vi.fn(async () => started),
    };
    const { user } = await renderWithDoc(
      <PluginPanel.Provider registry={new PluginRegistry(store)} vm={vm}>
        <PluginPanel.Root />
      </PluginPanel.Provider>,
    );

    await user.click(
      await screen.findByRole('button', { name: 'Run Test plugin' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Revoke access for Test plugin' }),
    );
    expect(await store.getActive('plugin.test')).toMatchObject({
      ok: true,
      value: { grants: { permissions: ['document.read'] } },
    });

    resolveStart({
      sessionId: 'test-session',
      post: vi.fn(async () => undefined),
      stop,
      closed: new Promise(() => undefined),
    });
    await waitFor(() => expect(stop).toHaveBeenCalledOnce());
    await waitFor(async () => {
      expect(await store.getActive('plugin.test')).toMatchObject({
        ok: true,
        value: { grants: { permissions: [] } },
      });
    });
  });
});
