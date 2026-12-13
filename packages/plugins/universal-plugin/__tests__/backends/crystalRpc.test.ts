import { describe, expect, it, vi } from 'vitest';
import { nodeId } from '../../src/ir/operation';
import {
  createCrystalRpcBackend,
  type CrystalRpc,
} from '../../src/backends/crystal/rpc';
import type { JsonValue } from '@crystal/plugin-runtime';

describe('createCrystalRpcBackend', () => {
  it('projects reads and one atomic mixed commit through the capability RPC seam', async () => {
    const rpc: CrystalRpc = vi.fn(
      async (method: string): Promise<JsonValue> => {
        if (method === 'document.selection') return { nodeIds: ['node_1'] };
        if (method === 'document.hydrate') {
          return {
            nodes: [
              {
                id: 'node_1',
                kind: 'rect',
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
          };
        }
        return { warnings: [] };
      },
    );
    const backend = createCrystalRpcBackend(rpc);

    expect(await backend.selection()).toEqual([nodeId('node_1')]);
    expect(await backend.hydrate([nodeId('node_1')])).toEqual(
      new Map([
        [
          nodeId('node_1'),
          {
            id: nodeId('node_1'),
            kind: 'rect',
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
    await expect(
      backend.commit('Mixed', [
        { kind: 'create-variable-set', ref: 'set_1' as never, name: 'Theme' },
        {
          kind: 'set-scalar',
          ref: nodeId('node_1'),
          prop: 'name',
          value: 'Renamed',
        },
      ]),
    ).resolves.toEqual([]);
    expect(rpc).toHaveBeenLastCalledWith('workspace.applyOperations', {
      label: 'Mixed',
      operations: [
        { kind: 'create-variable-set', ref: 'set_1', name: 'Theme' },
        { kind: 'set-scalar', ref: 'node_1', prop: 'name', value: 'Renamed' },
      ],
    });
  });

  it('accepts every degrade field the host can report, a skipped component property included', async () => {
    const warning = {
      host: 'crystal',
      ref: 'node_1',
      field: 'componentProperty',
      reason: 'the component has no property "Color"',
      from: { defId: 'Color', value: 'Red' },
      to: null,
    };
    const backend = createCrystalRpcBackend(async () => ({
      warnings: [warning],
    }));

    await expect(
      backend.commit('Set', [
        {
          kind: 'set-component-property',
          ref: nodeId('node_1'),
          defId: 'Color',
          value: 'Red',
        },
      ]),
    ).resolves.toEqual([{ ...warning, ref: nodeId('node_1') }]);
  });

  it('fails closed on malformed host responses', async () => {
    const backend = createCrystalRpcBackend(async () => ({
      nodes: [{ id: 'node_1' }],
    }));
    await expect(backend.hydrate([nodeId('node_1')])).rejects.toThrow(
      /invalid document\.hydrate response/i,
    );
  });
});
