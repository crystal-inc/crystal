import { describe, expect, it, vi } from 'vitest';
import { installDevTrace } from '@repo/shared';
import type { SessionBackend } from '@crystal/universal-plugin/session';
import { nodeId } from '@crystal/universal-plugin';
import type {
  InstalledPluginArtifact,
  JsonValue,
} from '@crystal/plugin-runtime';
import { createPluginRpcDispatcher } from '@/features/plugin-host/core/rpcDispatcher';
import { createCrystalRpcBackend } from '@crystal/universal-plugin/crystal';

const artifact = { pluginId: 'plugin.rpc-test' } as InstalledPluginArtifact;

// workspace.applyOperations response check from the 1.0.0 source
// fb96bb468f46d715b8927ec60e8d1642c7b068a6, backends/crystal/rpc.ts.
function decodeCrystal100Warnings(response: JsonValue): JsonValue[] {
  const fields = new Set([
    'gradientShear',
    'strokeDash',
    'imageScaleMode',
    'textStructure',
  ]);
  if (
    response === null ||
    typeof response !== 'object' ||
    Array.isArray(response) ||
    !('warnings' in response) ||
    !Array.isArray(response.warnings) ||
    response.warnings.some(
      (warning) =>
        warning === null ||
        typeof warning !== 'object' ||
        Array.isArray(warning) ||
        warning.host !== 'crystal' ||
        typeof warning.ref !== 'string' ||
        typeof warning.field !== 'string' ||
        !fields.has(warning.field) ||
        typeof warning.reason !== 'string' ||
        !Object.hasOwn(warning, 'from') ||
        !Object.hasOwn(warning, 'to'),
    )
  ) {
    throw new Error(
      'invalid workspace.applyOperations response from Crystal host',
    );
  }
  return response.warnings;
}

describe('createPluginRpcDispatcher', () => {
  it('keeps the released warning response readable and traces additional warnings on the host', async ({
    onTestFinished,
  }) => {
    const trace = installDevTrace();
    onTestFinished(() => trace.dispose());
    const warnings = [
      {
        host: 'crystal',
        ref: 'node_1',
        field: 'textStructure',
        reason: 'Plain text',
        from: 'rich',
        to: 'plain',
      },
      {
        host: 'crystal',
        ref: 'node_1',
        field: 'componentProperty',
        reason: 'Wrong type',
        from: { defId: 'title', value: false },
        to: null,
      },
    ] as const;
    const commit = vi.fn<SessionBackend['commit']>(async () =>
      warnings.map((warning) => ({ ...warning, ref: nodeId(warning.ref) })),
    );
    const dispatch = createPluginRpcDispatcher({
      backend: { commit },
      artifact,
    });
    const operations = [
      {
        kind: 'set-scalar',
        ref: nodeId('node_1'),
        prop: 'name',
        value: 'Edited',
      },
    ] as const;
    const response = await dispatch('workspace.applyOperations', {
      label: 'Edit',
      operations: [...operations],
    });
    expect(decodeCrystal100Warnings(response)).toEqual([warnings[0]]);
    expect(trace.entries).toEqual([
      expect.objectContaining({
        event: 'workspace.plugin-commit-warnings',
        details: {
          pluginId: artifact.pluginId,
          count: 2,
          fields: ['textStructure', 'componentProperty'],
        },
      }),
    ]);
    await expect(
      createCrystalRpcBackend(dispatch).commit('Edit', [...operations]),
    ).resolves.toEqual(warnings);
  });

  it('validates and commits document operations through the neutral backend', async () => {
    const commit = vi.fn(async () => []);
    const dispatch = createPluginRpcDispatcher({
      backend: { commit },
      artifact,
    });
    const result = await dispatch('workspace.applyOperations', {
      label: 'Rename',
      operations: [
        { kind: 'set-scalar', ref: 'node_1', prop: 'name', value: 'Renamed' },
      ],
    });

    expect(result).toEqual({ warnings: [] });
    expect(commit).toHaveBeenCalledWith('Rename', [
      { kind: 'set-scalar', ref: 'node_1', prop: 'name', value: 'Renamed' },
    ]);
  });

  it('commits mixed operation families through one atomic backend call', async () => {
    const commit = vi.fn<SessionBackend['commit']>(async () => []);
    const dispatch = createPluginRpcDispatcher({
      backend: { commit },
      artifact,
    });

    await dispatch('workspace.applyOperations', {
      label: 'Mixed route',
      operations: [
        { kind: 'create-variable-set', ref: 'set_1', name: 'Theme' },
        { kind: 'set-scalar', ref: 'node_1', prop: 'name', value: 'Renamed' },
      ],
    });
    expect(commit).toHaveBeenCalledOnce();
  });

  it('rejects malformed params before reaching the neutral backend', async () => {
    const commit = vi.fn<SessionBackend['commit']>();
    const dispatch = createPluginRpcDispatcher({
      backend: { commit },
      artifact,
    });

    await expect(
      dispatch('workspace.applyOperations', { operations: [] }),
    ).rejects.toMatchObject({
      kind: 'InvalidRequest',
    });
    expect(commit).not.toHaveBeenCalled();
  });

  it('projects selection and hydration through bounded document read methods', async () => {
    const commit = vi.fn<SessionBackend['commit']>(async () => []);
    const selection = vi.fn(async () => ['node_1' as never]);
    const hydrate = vi.fn(
      async () =>
        new Map([
          [
            'node_1' as never,
            {
              id: 'node_1' as never,
              kind: 'rect' as const,
              x: 1,
              y: 2,
              width: 3,
              height: 4,
              rotation: 0,
              name: 'Node',
              opacity: 1,
              visible: true,
              locked: false,
            },
          ],
        ]),
    );
    const dispatch = createPluginRpcDispatcher({
      backend: { commit, selection, hydrate },
      artifact,
    });

    await expect(dispatch('document.selection', null)).resolves.toEqual({
      nodeIds: ['node_1'],
    });
    await expect(
      dispatch('document.hydrate', { nodeIds: ['node_1'] }),
    ).resolves.toMatchObject({
      nodes: [{ id: 'node_1', kind: 'rect' }],
    });
    await expect(
      dispatch('document.hydrate', { nodeIds: ['node_1'], extra: true }),
    ).rejects.toMatchObject({
      kind: 'InvalidRequest',
    });
  });

  it('routes independent capability families without forcing operation-batch params', async () => {
    const commit = vi.fn<SessionBackend['commit']>();
    const network = vi.fn(async () => ({ status: 204 }));
    const dispatch = createPluginRpcDispatcher({
      backend: { commit },
      artifact,
      extensions: { 'network.request': network },
    });

    await expect(
      dispatch('network.request', {
        url: 'https://api.example/v1',
        method: 'GET',
      }),
    ).resolves.toEqual({ status: 204 });
    expect(network).toHaveBeenCalledWith({
      url: 'https://api.example/v1',
      method: 'GET',
    });
    expect(commit).not.toHaveBeenCalled();
  });

  it('opens only the installed UI artifact and releases every object URL on replace, close, and abort', async () => {
    const abort = new AbortController();
    const show = vi.fn();
    const close = vi.fn();
    const firstRevoke = vi.fn();
    const secondRevoke = vi.fn();
    const prepareUi = vi
      .fn()
      .mockResolvedValueOnce({
        html: '<p>first installed UI</p>',
        revoke: firstRevoke,
      })
      .mockResolvedValueOnce({
        html: '<p>second installed UI</p>',
        revoke: secondRevoke,
      })
      .mockResolvedValueOnce({
        html: '<p>third installed UI</p>',
        revoke: secondRevoke,
      });
    const dispatch = createPluginRpcDispatcher({
      backend: { commit: vi.fn(async () => []), ui: { show, close } as never },
      artifact,
      signal: abort.signal,
      prepareUi,
    });

    await dispatch('ui.open', {
      width: 420,
      height: 240,
      visible: true,
      title: 'Inspector',
    });
    expect(prepareUi).toHaveBeenCalledWith(artifact);
    expect(show).toHaveBeenLastCalledWith('<p>first installed UI</p>', {
      kind: 'html',
      width: 420,
      height: 240,
      visible: true,
      title: 'Inspector',
    });

    await dispatch('ui.open', {});
    expect(firstRevoke).toHaveBeenCalledOnce();
    await dispatch('ui.close', null);
    expect(close).toHaveBeenCalledOnce();
    expect(secondRevoke).toHaveBeenCalledOnce();

    await dispatch('ui.open', {});
    abort.abort();
    expect(secondRevoke).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('rejects guest-selected UI source and malformed presentation bounds', async () => {
    const dispatch = createPluginRpcDispatcher({
      backend: { commit: vi.fn(async () => []), ui: {} as never },
      artifact,
      prepareUi: vi.fn(),
    });

    const malformed: readonly JsonValue[] = [
      { html: '<script>host()</script>' },
      { width: 0 },
      { height: 2049 },
      { visible: 'yes' },
    ];

    for (const params of malformed) {
      await expect(dispatch('ui.open', params)).rejects.toMatchObject({
        kind: 'InvalidRequest',
      });
    }
  });

  it('routes private storage without accepting plugin identity from the guest', async () => {
    const storage = {
      getAsync: vi.fn(async () => ({ count: 2 })),
      setAsync: vi.fn(async () => undefined),
      keysAsync: vi.fn(async () => ['settings']),
      deleteAsync: vi.fn(async () => undefined),
    };
    const dispatch = createPluginRpcDispatcher({
      backend: { commit: vi.fn(async () => []), storage } as never,
      artifact,
    });

    await expect(
      dispatch('clientStorage.read', { key: 'settings' }),
    ).resolves.toEqual({
      found: true,
      value: { count: 2 },
    });
    await expect(
      dispatch('clientStorage.write', { key: 'settings', value: { count: 3 } }),
    ).resolves.toBeNull();
    await expect(dispatch('clientStorage.list', null)).resolves.toEqual({
      keys: ['settings'],
    });
    await expect(
      dispatch('clientStorage.delete', { key: 'settings' }),
    ).resolves.toBeNull();
    await expect(
      dispatch('clientStorage.read', {
        key: 'settings',
        pluginId: 'plugin.victim',
      }),
    ).rejects.toMatchObject({ kind: 'InvalidRequest' });
    expect(storage.getAsync).toHaveBeenCalledWith('settings');
  });
});
