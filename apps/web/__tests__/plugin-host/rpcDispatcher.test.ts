import { describe, expect, it, vi } from 'vitest';
import type { SessionBackend } from '@glaze/universal-plugin/session';
import { createPluginRpcDispatcher } from '@/features/plugin-host/core/rpcDispatcher';

describe('createPluginRpcDispatcher', () => {
  it('validates and commits document operations through the neutral backend', async () => {
    const commit = vi.fn(async () => []);
    const dispatch = createPluginRpcDispatcher({ commit });
    const result = await dispatch('document.applyOperations', {
      label: 'Rename',
      operations: [{ kind: 'set-scalar', ref: 'node_1', prop: 'name', value: 'Renamed' }],
    });

    expect(result).toEqual({ warnings: [] });
    expect(commit).toHaveBeenCalledWith('Rename', [
      { kind: 'set-scalar', ref: 'node_1', prop: 'name', value: 'Renamed' },
    ]);
  });

  it('rejects an operation family routed through the wrong permission method', async () => {
    const commit = vi.fn<SessionBackend['commit']>();
    const dispatch = createPluginRpcDispatcher({ commit });

    await expect(
      dispatch('variables.applyOperations', {
        label: 'Wrong route',
        operations: [{ kind: 'set-scalar', ref: 'node_1', prop: 'name', value: 'Renamed' }],
      }),
    ).rejects.toMatchObject({ kind: 'InvalidRequest' });
    expect(commit).not.toHaveBeenCalled();
  });

  it('rejects malformed params before reaching the neutral backend', async () => {
    const commit = vi.fn<SessionBackend['commit']>();
    const dispatch = createPluginRpcDispatcher({ commit });

    await expect(dispatch('document.applyOperations', { operations: [] })).rejects.toMatchObject({
      kind: 'InvalidRequest',
    });
    expect(commit).not.toHaveBeenCalled();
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
