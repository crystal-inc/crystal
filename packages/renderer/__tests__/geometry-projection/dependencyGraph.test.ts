import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '@repo/engine/testing';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import type { NodeComponents } from '@repo/engine/nodes';
import { geometryInvalidationsForDirty } from '../../src/systems/SceneGeometryProjection';
import type { DirtyFlags } from '../../src/types';
import {
  buildGeometryDependencyGraph,
  buildGeometryDependencyIndex,
  GeometryDependencyForest,
  PackedDependencyEdges,
  PreparedDependencyRoot,
  geometryRootOf,
  indexedFlowParent,
  planGeometryWorklist,
  touchesPreserveGeometryDependencies,
} from '../../src/systems/sceneGeometry/dependencyGraph';
import { graphGeometryRead } from '../../src/systems/sceneGeometry/readPlan';

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

describe('geometry quantity dependency graph', () => {
  it('captures edges without sorting until a caller traverses the old snapshot', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    const child = createNode('rect', { layoutChild: DEFAULT_FLEX_ITEM_LAYOUT });
    graph.addNode(frame);
    graph.addNode(child, frame.id);
    const sort = vi.spyOn(PackedDependencyEdges.prototype, 'orderByTask');
    const get = vi.spyOn(PackedDependencyEdges.prototype, 'get');
    try {
      const read = graphGeometryRead(graph);
      const snapshot = buildGeometryDependencyGraph(read, compareCodeUnits);
      expect(snapshot.tasks.length).toBeGreaterThan(0);
      expect(
        planGeometryWorklist(
          snapshot,
          [
            {
              nodeId: child.id,
              quantity: 'intrinsic-inline',
              reason: 'node-change',
            },
          ],
          compareCodeUnits,
        ).length,
      ).toBeGreaterThan(1);
      expect(indexedFlowParent(snapshot, child.id)).toBe(frame.id);

      const adoptable = buildGeometryDependencyGraph(read, compareCodeUnits);
      const forest = GeometryDependencyForest.adopt(adoptable)!;
      forest.replaceRoots(read, [frame.id]);
      expect(sort).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();

      graph.removeNode(child.id);
      expect(snapshot.edges.some((edge) => edge.to.nodeId === child.id)).toBe(
        true,
      );
      expect(snapshot.outgoing.size).toBeGreaterThan(0);
      expect(sort).toHaveBeenCalledOnce();
    } finally {
      sort.mockRestore();
      get.mockRestore();
      graph.destroy();
    }
  });

  it('retrieves outgoing edges for node ids containing the task-key separator', () => {
    const edges = new PackedDependencyEdges();
    const id = 'parent\0frame';
    edges.append((add) =>
      add(
        id,
        'final-transform',
        'child',
        'allocated-block',
        'container-allocation',
      ),
    );
    expect(edges.get(id + '\0final-transform')?.[0]?.to.nodeId).toBe('child');
  });

  it('keeps the index across layout edits that change no edge, and only those', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    frame.id = 'f';
    graph.addNode(frame);
    const child = createNode('frame', {
      children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
      layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
    });
    child.id = 'c';
    graph.addNode(child, 'f');
    const forest = GeometryDependencyForest.build(graphGeometryRead(graph));
    const preserves = (
      id: string,
      key: keyof NodeComponents,
      patch: Record<string, unknown>,
    ) => {
      const node = graph.getNode(id)!;
      return touchesPreserveGeometryDependencies(
        forest.index,
        {
          ...node,
          components: {
            ...node.components,
            [key]: { ...(node.components[key] as object), ...patch },
          },
        },
        new Set([key]),
      );
    };
    const flex = (patch: Partial<typeof DEFAULT_FLEX_LAYOUT>) => ({
      flexLayout: { ...DEFAULT_FLEX_LAYOUT, ...patch },
    });
    expect(
      preserves(
        'f',
        'children',
        flex({ distribution: { mode: 'packed', gap: 32 } }),
      ),
    ).toBe(true);
    expect(
      preserves(
        'f',
        'children',
        flex({ padding: { top: 1, right: 2, bottom: 3, left: 4 } }),
      ),
    ).toBe(true);
    expect(
      preserves('c', 'layoutChild', {
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      }),
    ).toBe(true);
    expect(preserves('f', 'children', flex({ direction: 'vertical' }))).toBe(
      false,
    );
    expect(
      preserves(
        'f',
        'children',
        flex({ sizing: { horizontal: 'fixed', vertical: 'hug' } }),
      ),
    ).toBe(false);
    expect(preserves('f', 'children', { flexLayout: undefined })).toBe(false);
    expect(preserves('c', 'layoutChild', { participation: 'absolute' })).toBe(
      false,
    );
  });

  it('replans siblings only for a container that reads its children', () => {
    const graph = createStandaloneSceneGraph();
    const add = (
      id: string,
      type: 'frame' | 'rect' | 'group',
      parentId?: string,
      init: Parameters<typeof createNode>[1] = {},
    ) => {
      const node = createNode(type, init);
      node.id = id;
      graph.addNode(node, parentId);
    };
    const containers = {
      fixed: {},
      flex: {
        children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
      },
    } as const;
    for (const [name, init] of Object.entries(containers)) {
      add(name, 'frame', undefined, init);
      for (let i = 0; i < 20; i++) {
        add(`${name}-${i}`, 'frame', name);
        add(`${name}-${i}-leaf`, 'rect', `${name}-${i}`);
      }
    }
    add('group', 'group');
    add('group-a', 'rect', 'group');
    add('group-b', 'rect', 'group');
    const index = buildGeometryDependencyGraph(
      graphGeometryRead(graph),
      compareCodeUnits,
    );
    const touched = (nodeId: string) =>
      new Set(
        planGeometryWorklist(
          index,
          [{ nodeId, quantity: 'reservation-inline', reason: 'child-size' }],
          compareCodeUnits,
        ).map((task) => task.nodeId),
      );
    // A fixed frame hands its size down only: one child's edit stays its own.
    expect(touched('fixed-3')).toEqual(new Set(['fixed-3']));
    // Flex flow places every sibling from each reservation.
    expect(touched('flex-3')).toContain('flex-12');
    expect(touched('flex-3')).toContain('flex');
    // An auto-fitting group refits to its children.
    expect(touched('group-a')).toContain('group');
  });

  it('re-indexes touched roots in both a built and adopted forest', () => {
    const graph = createStandaloneSceneGraph();
    const add = (
      id: string,
      type: 'frame' | 'rect' | 'text',
      parentId?: string,
      init: Parameters<typeof createNode>[1] = {},
    ) => {
      const node = createNode(type, init);
      node.id = id;
      graph.addNode(node, parentId);
    };
    const flex = {
      children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
    };
    add('a', 'frame', undefined, flex);
    add('a1', 'rect', 'a');
    add('a2', 'text', 'a');
    add('b', 'frame');
    add('b1', 'frame', 'b', flex);
    add('b11', 'rect', 'b1');
    add('c', 'frame');
    const read = graphGeometryRead(graph);
    const forests = [
      ['built', GeometryDependencyForest.build(read)],
      [
        'adopted',
        GeometryDependencyForest.adopt(
          buildGeometryDependencyGraph(read, compareCodeUnits),
        )!,
      ],
    ] as const;
    for (const [kind, forest] of forests)
      expect(forest.rootOf('b11'), kind).toBe('b');

    const apply = (
      forest: GeometryDependencyForest,
      changed: readonly string[],
    ) => {
      const roots = new Set<string>();
      for (const id of changed) {
        const before = forest.rootOf(id);
        if (before) roots.add(before);
        const after = geometryRootOf(read, id);
        if (after) roots.add(after);
      }
      forest.replaceRoots(read, roots);
    };
    const shape = (index: GeometryDependencyForest['index']) => ({
      outgoing: [...index.outgoing]
        .map(([key, edges]) => [
          key,
          edges.map((e) => JSON.stringify(e)).sort(),
        ])
        .sort(([x], [y]) => compareCodeUnits(x as string, y as string)),
      depth: [...index.depthByNodeId].sort(([x], [y]) =>
        compareCodeUnits(x, y),
      ),
    });
    const orderWithin = (
      index: GeometryDependencyForest['index'],
      ids: string[],
    ) =>
      [...ids].sort(
        (x, y) =>
          index.documentOrderByNodeId.get(x)! -
          index.documentOrderByNodeId.get(y)!,
      );
    const steps: [() => void, string[]][] = [
      [() => graph.moveNode('a2', 'b1'), ['a2']],
      [() => graph.removeNode('c'), ['c']],
      [() => add('d', 'frame', undefined, flex), ['d']],
      [() => graph.moveNode('a1', 'd'), ['a1']],
      [
        () =>
          graph.updateComponent('b', 'children', {
            flexLayout: DEFAULT_FLEX_LAYOUT,
          }),
        ['b'],
      ],
    ];
    try {
      for (const [edit, changed] of steps) {
        edit();
        const fresh = buildGeometryDependencyIndex(read);
        for (const [kind, forest] of forests) {
          apply(forest, changed);
          expect.soft(shape(forest.index), kind).toEqual(shape(fresh));
          for (const root of graph.getRootIds()) {
            const ids = [root, ...graph.getDescendants(root).map((n) => n.id)];
            expect
              .soft(orderWithin(forest.index, ids), `${kind} ${root}`)
              .toEqual(orderWithin(fresh, ids));
          }
        }
      }
    } finally {
      graph.destroy();
    }
  });

  it('answers every source task with exactly its edges, in their order', () => {
    const graph = createStandaloneSceneGraph();
    const add = (
      id: string,
      type: 'frame' | 'text' | 'rect',
      parentId?: string,
      init: Parameters<typeof createNode>[1] = {},
    ) => {
      const node = createNode(type, init);
      node.id = id;
      graph.addNode(node, parentId);
    };
    add('wide', 'frame', undefined, {
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'hug', vertical: 'hug' },
        },
      },
    });
    // Enough children that a target slot needs more than a few bits.
    for (let index = 0; index < 300; index += 1)
      add(`c${index}`, index % 3 === 0 ? 'text' : 'rect', 'wide', {
        ...(index % 7 === 0
          ? {
              layoutChild: {
                ...DEFAULT_FLEX_ITEM_LAYOUT,
                participation: 'absolute',
              },
            }
          : {}),
      });
    add('loose', 'frame');
    add('inner', 'text', 'loose');
    const read = graphGeometryRead(graph);
    const full = buildGeometryDependencyGraph(read, compareCodeUnits);

    const expected = new Map<string, string[]>();
    for (const edge of full.edges) {
      const key = `${edge.from.nodeId}\u0000${edge.from.quantity}`;
      expected.set(key, [...(expected.get(key) ?? []), JSON.stringify(edge)]);
    }
    const stored = [...full.outgoing].map(
      ([key, edges]) =>
        [key, edges.map((edge) => JSON.stringify(edge))] as const,
    );
    expect(new Map(stored)).toEqual(expected);
    expect(full.outgoing.size).toBe(expected.size);
    for (const [key, edges] of expected)
      expect(
        full.outgoing.get(key)?.map((edge) => JSON.stringify(edge)),
      ).toEqual(edges);
    expect(full.outgoing.get('c1\u0000baseline')).toBeUndefined();
    expect(full.outgoing.get('absent\u0000final-transform')).toBeUndefined();

    // A rebuilt subtree answers the same as a freshly indexed page.
    const forest = GeometryDependencyForest.build(read);
    graph.moveNode('c5', 'loose');
    forest.replaceRoots(read, ['wide', 'loose']);
    const fresh = buildGeometryDependencyIndex(read);
    const asStrings = (index: typeof fresh) =>
      new Map(
        [...index.outgoing].map(([key, edges]) => [
          key,
          edges.map((edge) => JSON.stringify(edge)),
        ]),
      );
    expect(asStrings(forest.index)).toEqual(asStrings(fresh));
  });

  it('reads each layer once to index a page, however many edges it has', () => {
    const graph = createStandaloneSceneGraph();
    try {
      const frame = createNode('frame', {
        children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
      });
      graph.addNode(frame);
      for (let index = 0; index < 50; index += 1)
        graph.addNode(
          createNode(index % 2 === 0 ? 'text' : 'rect', {
            layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
          }),
          frame.id,
        );
      const read = graphGeometryRead(graph);
      let reads = 0;
      const index = buildGeometryDependencyIndex({
        ...read,
        getNode: (id) => {
          reads += 1;
          return read.getNode(id);
        },
        getChildIds: (id) => read.getChildIds(id),
        getRootIds: () => read.getRootIds(),
      });
      expect(index.outgoing.size).toBeGreaterThan(300);
      expect(reads).toBe(51);
    } finally {
      graph.destroy();
    }
  });

  it('indexes a whole page exactly as one written layer by layer', () => {
    const layer = fc.record({
      type: fc.constantFrom('frame', 'group', 'rect', 'text'),
      flex: fc.boolean(),
      hug: fc.boolean(),
      absolute: fc.boolean(),
      parent: fc.nat(),
    });
    fc.assert(
      fc.property(fc.array(layer, { maxLength: 40 }), (layers) => {
        const graph = createStandaloneSceneGraph();
        try {
          const root = createNode('frame');
          root.id = 'root';
          graph.addNode(root);
          const containers = ['root'];
          layers.forEach(({ type, flex, hug, absolute, parent }, index) => {
            const node = createNode(type as 'frame', {
              layoutChild: {
                ...DEFAULT_FLEX_ITEM_LAYOUT,
                participation: absolute ? 'absolute' : 'flow',
              },
              ...(type === 'frame' && flex
                ? {
                    children: {
                      clipContent: false,
                      flexLayout: {
                        ...DEFAULT_FLEX_LAYOUT,
                        sizing: {
                          horizontal: 'fixed' as const,
                          vertical: hug ? ('hug' as const) : ('fixed' as const),
                        },
                      },
                    },
                  }
                : {}),
            });
            node.id = `n${index}`;
            graph.addNode(node, containers[parent % containers.length]);
            if (type === 'frame' || type === 'group') containers.push(node.id);
          });
          const read = graphGeometryRead(graph);
          const layerByLayer = new PreparedDependencyRoot('root');
          while (!layerByLayer.step(read, 0));
          const outgoing = new PackedDependencyEdges();
          layerByLayer.install(outgoing);
          const whole = buildGeometryDependencyIndex(read);
          expect([...whole.outgoing]).toEqual([...outgoing]);
          expect([...whole.edgeSignatureByNodeId!]).toEqual([
            ...layerByLayer.signatures,
          ]);
          expect([...whole.depthByNodeId]).toEqual([
            ...layerByLayer.depthByNodeId,
          ]);
        } finally {
          graph.destroy();
        }
      }),
    );
  });

  it('plans the same work from the unsorted index as from the full graph', () => {
    const graph = createStandaloneSceneGraph();
    const add = (
      id: string,
      type: 'frame' | 'text' | 'rect',
      parentId?: string,
      init: Parameters<typeof createNode>[1] = {},
    ) => {
      const node = createNode(type, init);
      node.id = id;
      graph.addNode(node, parentId);
    };
    add('root', 'frame', undefined, {
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'hug', vertical: 'fixed' },
        },
      },
    });
    add('row', 'frame', 'root', {
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    add('label', 'text', 'row');
    add('icon', 'rect', 'row');
    add('pinned', 'rect', 'root', {
      layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT, participation: 'absolute' },
    });
    add('loose', 'frame');
    add('inner', 'rect', 'loose');
    const read = graphGeometryRead(graph);
    const full = buildGeometryDependencyGraph(read, compareCodeUnits);
    const index = buildGeometryDependencyIndex(read);
    expect(index.depthByNodeId).toEqual(full.depthByNodeId);
    expect(index.documentOrderByNodeId).toEqual(full.documentOrderByNodeId);
    const sortedOutgoing = (outgoing: typeof index.outgoing) =>
      [...outgoing]
        .map(([key, edges]) => [
          key,
          edges.map((edge) => JSON.stringify(edge)).sort(),
        ])
        .sort(([a], [b]) => compareCodeUnits(a as string, b as string));
    expect(sortedOutgoing(index.outgoing)).toEqual(
      sortedOutgoing(full.outgoing),
    );
    // Construction adds each edge once; nothing downstream deduplicates.
    expect(new Set(full.edges.map((edge) => JSON.stringify(edge))).size).toBe(
      full.edges.length,
    );
    for (const nodeId of ['label', 'icon', 'pinned', 'row', 'inner']) {
      for (const quantity of ['intrinsic-inline', 'final-transform'] as const) {
        const facts = [{ nodeId, quantity, reason: 'node-change' as const }];
        expect(planGeometryWorklist(index, facts, compareCodeUnits)).toEqual(
          planGeometryWorklist(full, facts, compareCodeUnits),
        );
      }
    }
  });

  it('returns the same canonical frontier for node and component permutations', () => {
    const graph = createStandaloneSceneGraph();
    const ids = ['z-root', 'a-child', 'm-text', 'b-rect'];
    for (const [index, id] of ids.entries()) {
      const node = createNode(
        index === 0 ? 'frame' : index === 2 ? 'text' : 'rect',
      );
      node.id = id;
      graph.addNode(node, index === 1 ? ids[0] : undefined);
    }
    const components: readonly (keyof NodeComponents)[] = [
      'transform',
      'text',
      'children',
      'strokes',
      'appearance',
      'points',
      'fills',
    ];
    const version = graph.getVersion();
    const snapshots = ids.map((id) => graph.getNode(id));
    try {
      fc.assert(
        fc.property(
          fc.shuffledSubarray(ids, {
            minLength: ids.length,
            maxLength: ids.length,
          }),
          fc.array(fc.subarray([...components]), {
            minLength: ids.length,
            maxLength: ids.length,
          }),
          fc.boolean(),
          (permutation, componentSets, allowTranslation) => {
            const touches = new Map(
              ids.map((id, index) => [id, new Set(componentSets[index])]),
            );
            const dirty: DirtyFlags = {
              isEmpty: false,
              nodes: new Set(ids),
              nodeTouches: touches,
              transformPositionOnly: new Map(ids.map((id) => [id, true])),
              viewport: false,
              selection: false,
              background: false,
              cursor: false,
              editing: false,
              tokens: false,
              presence: false,
            };
            const expected = geometryInvalidationsForDirty(
              graph,
              dirty,
              allowTranslation,
            );
            const reordered = {
              ...dirty,
              nodes: new Set(permutation),
              nodeTouches: new Map(
                [...touches]
                  .reverse()
                  .map(([id, keys]) => [id, new Set([...keys].reverse())]),
              ),
            };
            expect(
              geometryInvalidationsForDirty(graph, reordered, allowTranslation),
            ).toEqual(expected);
            expect(graph.getVersion()).toBe(version);
            for (const [index, id] of ids.entries())
              expect(graph.getNode(id)).toBe(snapshots[index]);
          },
        ),
        { numRuns: 200, seed: 20261002 },
      );
    } finally {
      graph.destroy();
    }
  });

  it('maps production dirty component facts to the minimal semantic frontier', () => {
    const graph = createStandaloneSceneGraph();
    const text = createNode('text');
    text.id = 'text';
    graph.addNode(text);
    const dirty = {
      nodes: new Set([text.id]),
      nodeTouches: new Map([[text.id, new Set(['text' as const])]]),
      editing: false,
    } as unknown as DirtyFlags;

    expect(geometryInvalidationsForDirty(graph, dirty)).toEqual([
      { nodeId: text.id, quantity: 'baseline', reason: 'text-content' },
      {
        nodeId: text.id,
        quantity: 'intrinsic-block',
        reason: 'text-content',
      },
      {
        nodeId: text.id,
        quantity: 'intrinsic-inline',
        reason: 'text-content',
      },
    ]);
    const fillDirty = {
      ...dirty,
      nodeTouches: new Map([[text.id, new Set(['fills' as const])]]),
    } as unknown as DirtyFlags;
    expect(geometryInvalidationsForDirty(graph, fillDirty)).toEqual([]);
  });

  it('omits only a settled root x/y edit from derived local geometry', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame');
    root.id = 'root';
    const child = createNode('rect');
    child.id = 'child';
    graph.addNode(root);
    graph.addNode(child, root.id);
    const nodes = new Set([root.id]);
    const nodeTouches = new Map([[root.id, new Set(['transform' as const])]]);
    const transformPositionOnly = new Map([[root.id, true]]);
    const dirty = {
      nodes,
      nodeTouches,
      transformPositionOnly,
      editing: false,
    } as unknown as DirtyFlags;

    expect(geometryInvalidationsForDirty(graph, dirty, true)).toEqual([]);
    expect(geometryInvalidationsForDirty(graph, dirty, false)).toHaveLength(5);
    const sourceProof = vi
      .spyOn(graph, 'hasCompleteShadowProjection')
      .mockReturnValue(false);
    expect(geometryInvalidationsForDirty(graph, dirty, true)).toHaveLength(5);
    sourceProof.mockRestore();
    transformPositionOnly.set(root.id, false);
    expect(geometryInvalidationsForDirty(graph, dirty, true)).toHaveLength(5);
    nodes.clear();
    nodes.add(child.id);
    nodeTouches.delete(root.id);
    nodeTouches.set(child.id, new Set(['transform']));
    transformPositionOnly.set(child.id, true);
    expect(geometryInvalidationsForDirty(graph, dirty, true)).toHaveLength(5);
  });

  it('models the allocated-text back edge and closes only reachable semantic work', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'hug', vertical: 'hug' },
        },
      },
    });
    frame.id = 'frame';
    const text = createNode('text');
    text.id = 'text';
    const sibling = createNode('rect');
    sibling.id = 'sibling';
    const unrelated = createNode('rect');
    unrelated.id = 'unrelated';
    graph.addNode(frame);
    graph.addNode(text, frame.id);
    graph.addNode(sibling, frame.id);
    graph.addNode(unrelated);

    const dependencyGraph = buildGeometryDependencyGraph(
      graphGeometryRead(graph),
      compareCodeUnits,
    );
    expect(planGeometryWorklist(dependencyGraph, [], compareCodeUnits)).toEqual(
      [],
    );
    const textBackEdge = dependencyGraph.edges.find(
      ({ from, to }) =>
        from.nodeId === text.id &&
        from.quantity === 'allocated-inline' &&
        to.nodeId === text.id &&
        to.quantity === 'intrinsic-block',
    );

    expect(textBackEdge).toMatchObject({
      reason: 'text-inline-measurement',
      backEdge: true,
    });
    expect(
      dependencyGraph.edges.find(
        ({ from, to }) =>
          from.nodeId === text.id &&
          from.quantity === 'intrinsic-block' &&
          to.nodeId === frame.id &&
          to.quantity === 'intrinsic-block',
      ),
    ).toMatchObject({ reason: 'hug-intrinsic', backEdge: true });
    expect(
      dependencyGraph.edges.find(
        ({ from, to }) =>
          from.nodeId === text.id &&
          from.quantity === 'baseline' &&
          to.nodeId === frame.id &&
          to.quantity === 'allocated-block',
      ),
    ).toMatchObject({ reason: 'baseline-measurement', backEdge: true });

    const worklist = planGeometryWorklist(
      dependencyGraph,
      [
        {
          nodeId: text.id,
          quantity: 'allocated-inline',
          reason: 'container-size',
        },
      ],
      compareCodeUnits,
    );

    expect(worklist.some(({ nodeId }) => nodeId === frame.id)).toBe(true);
    expect(worklist.some(({ nodeId }) => nodeId === text.id)).toBe(true);
    expect(worklist.some(({ nodeId }) => nodeId === sibling.id)).toBe(true);
    expect(worklist.some(({ nodeId }) => nodeId === unrelated.id)).toBe(false);

    const textContentWorklist = planGeometryWorklist(
      dependencyGraph,
      [
        {
          nodeId: text.id,
          quantity: 'intrinsic-block',
          reason: 'text-content',
        },
      ],
      compareCodeUnits,
    );
    expect(
      textContentWorklist.some(
        ({ nodeId, quantity }) =>
          nodeId === frame.id && quantity === 'intrinsic-block',
      ),
    ).toBe(true);
    expect(
      textContentWorklist.some(({ nodeId }) => nodeId === unrelated.id),
    ).toBe(false);
  });

  it('canonicalizes duplicate and permuted invalidation facts byte-for-byte', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame');
    parent.id = 'parent';
    const child = createNode('rect');
    child.id = 'child';
    graph.addNode(parent);
    graph.addNode(child, parent.id);
    const dependencyGraph = buildGeometryDependencyGraph(
      graphGeometryRead(graph),
      compareCodeUnits,
    );
    const facts = [
      {
        nodeId: child.id,
        quantity: 'reservation-inline' as const,
        reason: 'child-size' as const,
      },
      {
        nodeId: parent.id,
        quantity: 'allocated-block' as const,
        reason: 'container-size' as const,
      },
    ];

    const forward = planGeometryWorklist(
      dependencyGraph,
      facts,
      compareCodeUnits,
    );
    const permuted = planGeometryWorklist(
      dependencyGraph,
      [facts[1]!, facts[0]!, facts[1]!, facts[0]!],
      compareCodeUnits,
    );

    expect(JSON.stringify(permuted)).toBe(JSON.stringify(forward));
  });
});
