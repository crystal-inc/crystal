import { describe, expect, it, vi } from 'vitest';
import type { SessionBackend } from '@glaze/universal-plugin/session';
import { createPluginRpcDispatcher } from '@/features/plugin-host/core/rpcDispatcher';

describe('createPluginRpcDispatcher', () => {
  it('validates and commits document operations through the neutral backend', async () => {
    const commit = vi.fn(async () => []);
    const dispatch = createPluginRpcDispatcher({ commit });
    const result = await dispatch('workspace.applyOperations', {
      label: 'Rename',
      operations: [{ kind: 'set-scalar', ref: 'node_1', prop: 'name', value: 'Renamed' }],
    });

    expect(result).toEqual({ warnings: [] });
    expect(commit).toHaveBeenCalledWith('Rename', [
      { kind: 'set-scalar', ref: 'node_1', prop: 'name', value: 'Renamed' },
    ]);
  });

  it('commits mixed operation families through one atomic backend call', async () => {
    const commit = vi.fn<SessionBackend['commit']>(async () => []);
    const dispatch = createPluginRpcDispatcher({ commit });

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
    const dispatch = createPluginRpcDispatcher({ commit });

    await expect(dispatch('workspace.applyOperations', { operations: [] })).rejects.toMatchObject({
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
    const dispatch = createPluginRpcDispatcher({ commit, selection, hydrate });

    await expect(dispatch('document.selection', null)).resolves.toEqual({ nodeIds: ['node_1'] });
    await expect(dispatch('document.hydrate', { nodeIds: ['node_1'] })).resolves.toMatchObject({
      nodes: [{ id: 'node_1', kind: 'rect' }],
    });
    await expect(dispatch('document.hydrate', { nodeIds: ['node_1'], extra: true })).rejects.toMatchObject({
      kind: 'InvalidRequest',
    });
  });

  it('routes independent capability families without forcing operation-batch params', async () => {
    const commit = vi.fn<SessionBackend['commit']>();
    const network = vi.fn(async () => ({ status: 204 }));
    const dispatch = createPluginRpcDispatcher({ commit }, { 'network.request': network });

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
});
