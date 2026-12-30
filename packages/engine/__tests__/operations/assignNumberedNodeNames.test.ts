import { describe, expect, it, vi } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { materializeInstancePropertyOverrides } from '../../src/scene/instanceOverrideStorage';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  assignNumberedNodeNames,
  withNumberedNodeNames,
  type NodeNameAssigner,
} from '../../src/operations/assignNumberedNodeNames';

describe('automatic node names', () => {
  it('reserves authored instance names without store scans or full-node reads', () => {
    const graph = createStandaloneSceneGraph();
    const authored = {
      ...createNode('frame', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        instanceOverrides: {
          properties: [
            {
              layerPath: [],
              property: { kind: 'node-field', field: 'name' },
              value: { kind: 'value', value: 'Hero 9' },
            },
          ],
        },
      }),
      name: 'Card 2',
    };
    graph.addNode(authored);
    const names = vi.spyOn(graph, 'getNodeNames');
    for (const method of ['getNode', 'getNodeLive', 'getAllNodes'] as const) {
      vi.spyOn(graph, method).mockImplementation(() => {
        throw new Error('Naming must not read full nodes');
      });
    }
    const copies = [{ ...authored }, { ...authored }];
    assignNumberedNodeNames(graph, copies);
    expect(copies.map((node) => node.name)).toEqual(['Hero 10', 'Hero 11']);
    expect(names).not.toHaveBeenCalled();
    expect(authored.name).toBe('Card 2');
    expect(
      materializeInstancePropertyOverrides(
        authored,
        [],
        authored.components.instanceOverrides!.properties,
      ).name,
    ).toBe('Hero 9');
  });

  it('checks paste collisions after a rename without another full scan', () => {
    const graph = createStandaloneSceneGraph();
    const source = { ...createNode('rect'), name: 'Tile 2' };
    graph.addNode(source);
    const scan = vi.spyOn(graph, 'getNodeNames');
    const paste = (name: string) => {
      const node = { ...createNode('rect'), name };
      withNumberedNodeNames((assign) => assign(graph, node), 'collision-only');
      graph.addNode(node);
      return node.name;
    };
    expect(paste('Tile 2')).toBe('Tile 3');
    graph.updateNode(source.id, { name: 'Tile 8' });
    expect(paste('Tile 2')).toBe('Tile 2');
    expect(paste('Tile 3')).toBe('Tile 9');
    expect(scan).not.toHaveBeenCalled();
    graph.destroy();
  });

  it('retains the initial name snapshot only for the current batch', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('frame'), name: 'Frame 2' });
    const nodes = [
      createNode('frame'),
      createNode('frame'),
      createNode('frame'),
    ];
    withNumberedNodeNames((assign) => {
      assign(graph, nodes[0]!);
      graph.addNode({ ...createNode('frame'), name: 'Frame 8' });
      assign(graph, nodes[1]!);
    });
    assignNumberedNodeNames(graph, [nodes[2]!]);
    expect(nodes.map((n) => n.name)).toEqual(['Frame 3', 'Frame 4', 'Frame 9']);
    graph.destroy();
  });

  it('treats a preset label ending in digits as a literal base', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('frame'), name: 'iPhone 16 2' });
    const node = { ...createNode('frame'), name: 'iPhone 16' };
    assignNumberedNodeNames(graph, [node], 'iPhone 16');
    expect(node.name).toBe('iPhone 16 3');
  });

  it('reserves names once for a mixed batch including custom names and descendants', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('frame'), name: 'Frame 5' });
    graph.addNode({ ...createNode('rect'), name: 'Przycisk 2' });
    const nodes = [
      createNode('frame'),
      { ...createNode('frame'), name: 'Frame 3' },
      { ...createNode('rect'), name: 'Przycisk' },
      { ...createNode('text'), name: 'Przycisk 1' },
    ];
    assignNumberedNodeNames(graph, nodes);
    expect(nodes.map((node) => node.name)).toEqual([
      'Frame 6',
      'Frame 7',
      'Przycisk 3',
      'Przycisk 4',
    ]);
  });

  it('increments suffixes larger than the safe integer limit without rounding or collision', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('frame'), name: 'Frame 9007199254740993' });
    const nodes = [createNode('frame'), createNode('frame')];
    assignNumberedNodeNames(graph, nodes);
    expect(nodes.map((node) => node.name)).toEqual([
      'Frame 9007199254740994',
      'Frame 9007199254740995',
    ]);
  });

  it('keeps canonical suffixes distinct from authored leading zeroes and crosses the safe integer boundary', () => {
    const graph = createStandaloneSceneGraph();
    for (const name of ['Frame 09', 'Frame 0', 'Label 9007199254740991']) {
      graph.addNode({ ...createNode('frame'), name });
    }
    const nodes = ['Frame', 'Frame 09', 'Label', 'Label'].map((name) => ({
      ...createNode('frame'),
      name,
    }));
    assignNumberedNodeNames(graph, nodes);
    expect(nodes.map((node) => node.name)).toEqual([
      'Frame 1',
      'Frame 09 1',
      'Label 9007199254740992',
      'Label 9007199254740993',
    ]);
  });

  it('reserves names independently for each page throughout one action', () => {
    const first = createStandaloneSceneGraph();
    const second = createStandaloneSceneGraph();
    first.addNode({ ...createNode('frame'), name: 'Frame 1' });
    second.addNode({ ...createNode('frame'), name: 'Frame 9' });
    const nodes = [
      createNode('frame'),
      createNode('frame'),
      createNode('frame'),
    ];
    withNumberedNodeNames((assign) => {
      assign(first, nodes[0]!);
      assign(second, nodes[1]!);
      assign(first, nodes[2]!);
    });
    expect(nodes.map((node) => node.name)).toEqual([
      'Frame 2',
      'Frame 10',
      'Frame 3',
    ]);
  });

  it('retires a failed naming batch and does not retain its unused reservations', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('frame'), name: 'Frame 1' });
    let late: NodeNameAssigner = () => {
      throw new Error('allocator not captured');
    };
    expect(() =>
      withNumberedNodeNames((assign) => {
        late = assign;
        assign(graph, createNode('frame'));
        throw new Error('write failed');
      }),
    ).toThrow('write failed');
    expect(() => late(graph, createNode('frame'))).toThrow(
      'Node naming batch has ended',
    );
    const next = createNode('frame');
    assignNumberedNodeNames(graph, [next]);
    expect(next.name).toBe('Frame 2');
  });

  it('preserves free authored names and reserves exact collisions within one paste batch', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('rect'), name: 'Frame 9' });
    const nodes = ['AL H C', 'Frame 3', 'Layer 09', 'AL H C', 'Layer 09'].map(
      (name) => ({ ...createNode('rect'), name }),
    );
    withNumberedNodeNames((assign) => {
      for (const node of nodes) assign(graph, node);
    }, 'collision-only');
    expect(nodes.map((node) => node.name)).toEqual([
      'AL H C',
      'Frame 3',
      'Layer 09',
      'AL H C 1',
      'Layer 09 1',
    ]);
    const created = createNode('frame');
    assignNumberedNodeNames(graph, [created]);
    expect(created.name).toBe('Frame 10');
  });

  it.each([
    {
      names: ['Frame 9007199254740993', 'Frame', 'Frame 9007199254740993'],
      expected: [
        'Frame 9007199254740993',
        'Frame 9007199254740994',
        'Frame 9007199254740995',
      ],
    },
    {
      names: ['Frame', 'Frame 9007199254740993', 'Frame'],
      expected: ['Frame 3', 'Frame 9007199254740993', 'Frame 9007199254740994'],
    },
  ])(
    'reserves retained high suffixes for later same-family collisions ($names)',
    ({ names, expected }) => {
      const graph = createStandaloneSceneGraph();
      for (const name of ['Frame', 'Frame 2'])
        graph.addNode({ ...createNode('frame'), name });
      const nodes = names.map((name) => ({ ...createNode('frame'), name }));
      withNumberedNodeNames((assign) => {
        for (const node of nodes) assign(graph, node);
      }, 'collision-only');
      expect(nodes.map((node) => node.name)).toEqual(expected);
    },
  );

  it('preserves a free authored instance name on paste while numbering an exact collision', () => {
    const graph = createStandaloneSceneGraph();
    const authored = {
      ...createNode('frame', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        instanceOverrides: {
          properties: [
            {
              layerPath: [],
              property: { kind: 'node-field', field: 'name' },
              value: { kind: 'value', value: 'Authored' },
            },
          ],
        },
      }),
      name: 'Authored',
    };
    const retained = { ...authored };
    const collision = { ...authored };
    withNumberedNodeNames((assign) => {
      assign(graph, retained);
      assign(graph, collision);
    }, 'collision-only');

    expect(retained.name).toBe('Authored');
    expect(retained.components).toBe(authored.components);
    expect(
      materializeInstancePropertyOverrides(
        retained,
        [],
        retained.components.instanceOverrides!.properties,
      ).name,
    ).toBe('Authored');
    expect(collision.name).toBe('Authored 1');
    expect(
      materializeInstancePropertyOverrides(
        collision,
        [],
        collision.components.instanceOverrides!.properties,
      ).name,
    ).toBe('Authored 1');
    expect(
      materializeInstancePropertyOverrides(
        authored,
        [],
        authored.components.instanceOverrides!.properties,
      ).name,
    ).toBe('Authored');
  });

  it('keeps collision-only reservations local to each graph and retires them after failure', () => {
    const first = createStandaloneSceneGraph();
    const second = createStandaloneSceneGraph();
    let late: NodeNameAssigner = () => {
      throw new Error('allocator not captured');
    };
    const nodes = ['Authored', 'Authored', 'Authored'].map((name) => ({
      ...createNode('rect'),
      name,
    }));
    expect(() =>
      withNumberedNodeNames((assign) => {
        late = assign;
        assign(first, nodes[0]!);
        assign(second, nodes[1]!);
        assign(first, nodes[2]!);
        throw new Error('paste failed');
      }, 'collision-only'),
    ).toThrow('paste failed');
    expect(nodes.map((node) => node.name)).toEqual([
      'Authored',
      'Authored',
      'Authored 1',
    ]);
    expect(() => late(first, createNode('rect'))).toThrow(
      'Node naming batch has ended',
    );
    const retry = { ...createNode('rect'), name: 'Authored' };
    withNumberedNodeNames((assign) => assign(first, retry), 'collision-only');
    expect(retry.name).toBe('Authored');
  });
});
