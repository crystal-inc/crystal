import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { hasComponent } from '@repo/engine/nodes';
import { removeNodesPreservingComponentInstances } from '@repo/engine/operations';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
  createTestSceneGraphsByPage,
} from '@repo/engine/testing';
import { SceneGraph, type ComponentIndexReader, type SceneGraphLike } from '@repo/engine/scene';
import { addInstance, addSet } from './_removeNodesFixtures';

function expectNativeSnapshotRoundTrip(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
): void {
  const snapshot = encodeNativeSceneSnapshot(graph, graph.getRootIds());
  expect(
    encodeNativeSceneSnapshot(
      decodeNativeSceneSnapshot(snapshot),
      snapshot.rootIds,
    ),
  ).toEqual(snapshot);
}

const PAGE_ID = 'page';

function removeNodes(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
  components: ComponentIndexReader = createTestComponentIndex(graph, PAGE_ID),
): void {
  removeNodesPreservingComponentInstances({
    pageId: PAGE_ID,
    scenes: createTestSceneGraphsByPage(graph, PAGE_ID),
    components,
    nodeIds,
  });
}

describe('removeNodesPreservingComponentInstances', () => {
  it.each([1, 10, 100])('publishes one coherent removal for %s selected roots', (count) => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, Symbol('test'));
    const parent = createTestNode('frame');
    graph.addNode(parent);
    const ids: string[] = [];
    graph.batchUpdate(() => {
      for (let i = 0; i < 1000; i++) graph.addNode(createTestNode('rect'));
      for (let i = 0; i < count; i++) {
        const node = createTestNode(i % 2 === 0 ? 'text' : 'rect');
        graph.addNode(node, parent.id);
        ids.push(node.id);
      }
    });
    const publications: number[] = [];
    const stop = graph.subscribeAll(() => publications.push(graph.getChildIds(parent.id).length));
    const reads = vi.spyOn(nodes, 'get');
    try {
      removeNodes(graph, ids);
      expect(reads.mock.calls.length).toBeLessThan(count * 20 + 40);
      expect(publications).toEqual([0]);
      expect(graph.getNode(parent.id)).toBeDefined();
    } finally {
      reads.mockRestore();
      stop();
      graph.destroy();
      doc.destroy();
    }
  });

  it.each(['text', 'rect', 'frame'] as const)(
    'does not enumerate page content when deleting ordinary %s content',
    (type) => {
      const graph = createStandaloneSceneGraph();
      const parent = createTestNode('frame');
      graph.addNode(parent);
      const removed = createTestNode(type);
      graph.addNode(removed, parent.id);
      if (type === 'frame') graph.addNode(createTestNode('text'), removed.id);
      const survivor = createTestNode('rect');
      graph.addNode(survivor, parent.id);
      const survivorBefore = graph.getNode(survivor.id);
      // Work-budget assertion at the supplied scene interface: deletion of
      // ordinary content must not enumerate the whole page for component refs.
      const enumerate = vi.spyOn(graph, 'getAllNodes');
      try {
        removeNodes(graph, [removed.id]);
        expect(graph.getNode(removed.id)).toBeUndefined();
        expect(graph.getChildIds(parent.id)).toEqual([survivor.id]);
        expect(graph.getNode(survivor.id)).toEqual(survivorBefore);
        expect(enumerate).not.toHaveBeenCalled();
      } finally {
        enumerate.mockRestore();
      }
    },
  );

  it('keeps same-id component references on another page', () => {
    const source = createStandaloneSceneGraph();
    const other = createStandaloneSceneGraph();
    const sourceSet = createTestNode('frame', {
      componentSet: { defaultVariantId: 'source-variant', variantAxes: [] },
    });
    sourceSet.id = 'same-id';
    source.addNode(sourceSet);
    const otherSet = createTestNode('frame', {
      componentSet: { defaultVariantId: 'other-variant', variantAxes: [] },
    });
    otherSet.id = 'same-id';
    other.addNode(otherSet);
    const owner = createTestNode('frame', {
      componentSet: { defaultVariantId: 'owner-variant', variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          {
            id: 'swap-def',
            name: 'Icon',
            type: 'instanceSwap',
            defaultValue: otherSet.id,
          },
        ],
      },
    });
    owner.id = 'owner';
    other.addNode(owner);
    const graphs = new Map([
      ['source', source],
      ['other', other],
    ]);
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) => {
        const graph = graphs.get(pageId);
        const node = graph?.getNode(nodeId);
        return graph && node && hasComponent(node, 'componentSet')
          ? { address: { pageId, nodeId }, node, scene: graph }
          : undefined;
      },
      getComponentSet: ({ pageId, nodeId }) => {
        const node = graphs.get(pageId)?.getNode(nodeId);
        return node && hasComponent(node, 'componentSet') ? node : undefined;
      },
      getVariant: () => undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };

    removeNodesPreservingComponentInstances({
      pageId: 'source',
      scenes: {
        getPageIds: () => [...graphs.keys()],
        scene: (pageId) => graphs.get(pageId)!,
      },
      components,
      nodeIds: [sourceSet.id],
    });

    expect(
      other.getNode(owner.id)?.components.componentPropertyDefs?.definitions,
    ).toEqual([
      expect.objectContaining({
        id: 'swap-def',
        defaultValue: otherSet.id,
      }),
    ]);
  });

  it('keeps an ambiguous cross-page component reference when deleting only one matching source', () => {
    const firstSource = createStandaloneSceneGraph();
    const secondSource = createStandaloneSceneGraph();
    const consumer = createStandaloneSceneGraph();
    for (const graph of [firstSource, secondSource]) {
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      set.id = 'shared-set';
      graph.addNode(set);
    }
    const owner = createTestNode('frame', {
      componentSet: { defaultVariantId: 'owner-variant', variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          {
            id: 'swap-def',
            name: 'Icon',
            type: 'instanceSwap',
            defaultValue: 'shared-set',
            preferredValues: ['shared-set'],
          },
        ],
      },
    });
    owner.id = 'owner';
    consumer.addNode(owner);
    const graphs = new Map([
      ['first', firstSource],
      ['second', secondSource],
      ['consumer', consumer],
    ]);
    const matchingPages = (nodeId: string) =>
      [...graphs]
        .filter(([, graph]) => {
          const node = graph.getNode(nodeId);
          return node !== undefined && hasComponent(node, 'componentSet');
        })
        .map(([pageId]) => pageId);
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) => {
        const localGraph = graphs.get(pageId);
        const local = localGraph?.getNode(nodeId);
        if (localGraph && local && hasComponent(local, 'componentSet')) {
          return {
            address: { pageId, nodeId },
            node: local,
            scene: localGraph,
          };
        }
        const matches = matchingPages(nodeId);
        if (matches.length !== 1) return undefined;
        const sourcePageId = matches[0]!;
        const sourceGraph = graphs.get(sourcePageId)!;
        return {
          address: { pageId: sourcePageId, nodeId },
          node: sourceGraph.getNode(nodeId)!,
          scene: sourceGraph,
        };
      },
      getComponentSet: ({ pageId, nodeId }) => {
        const node = graphs.get(pageId)?.getNode(nodeId);
        return node && hasComponent(node, 'componentSet') ? node : undefined;
      },
      getVariant: () => undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };

    removeNodesPreservingComponentInstances({
      pageId: 'first',
      scenes: {
        getPageIds: () => [...graphs.keys()],
        scene: (pageId) => graphs.get(pageId)!,
      },
      components,
      nodeIds: ['shared-set'],
    });

    expect(
      consumer.getNode(owner.id)?.components.componentPropertyDefs?.definitions,
    ).toEqual([
      expect.objectContaining({
        id: 'swap-def',
        defaultValue: 'shared-set',
        preferredValues: ['shared-set'],
      }),
    ]);
  });

  it('detaches an instance of a deleted variant without switching it to a survivor', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variants } = addSet(graph);
    const instance = addInstance(graph, set.id, variants[0]!.id);

    removeNodes(graph, [variants[0]!.id]);

    expect(graph.getNode(variants[0]!.id)).toBeUndefined();
    expect(
      graph.getNode(set.id)?.components.componentSet?.defaultVariantId,
    ).toBe(variants[1]!.id);
    const preserved = graph.getNode(instance.id)!;
    expect(hasComponent(preserved, 'instance')).toBe(false);
    expect(graph.getChildren(instance.id)).toHaveLength(1);
  });

  it('detaches every external instance before deleting its whole ComponentSet', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variants } = addSet(graph);
    const first = addInstance(graph, set.id, variants[0]!.id);
    const second = addInstance(graph, set.id, variants[1]!.id);

    removeNodes(graph, [set.id]);

    expect(graph.getNode(set.id)).toBeUndefined();
    for (const id of [first.id, second.id]) {
      const preserved = graph.getNode(id)!;
      expect(hasComponent(preserved, 'instance')).toBe(false);
      expect(graph.getChildren(id)).toHaveLength(1);
    }
  });

  it('does not preserve an instance that is itself included in the deletion', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variants } = addSet(graph, 1);
    const instance = addInstance(graph, set.id, variants[0]!.id);

    removeNodes(graph, [set.id, instance.id]);

    expect(graph.getNode(set.id)).toBeUndefined();
    expect(graph.getNode(instance.id)).toBeUndefined();
  });

  it.each([false, true])(
    'removes an instance-swap definition whose default target is deleted (nested: %s)',
    (nested) => {
      const graph = createStandaloneSceneGraph();
      const target = addSet(graph, 1);
      const survivingTarget = addSet(graph, 1);
      const owner = addSet(graph, 1);
      graph.updateComponent(owner.set.id, 'componentPropertyDefs', {
        definitions: [
          {
            id: 'swap-def',
            name: 'Icon',
            type: 'instanceSwap',
            defaultValue: target.set.id,
            preferredValues: [target.set.id],
          },
        ],
      });
      const nestedInstance = addInstance(
        graph,
        survivingTarget.set.id,
        survivingTarget.variants[0]!.id,
      );
      graph.updateComponent(nestedInstance.id, 'componentPropertyRefs', {
        mainComponent: 'swap-def',
      });
      graph.moveNode(nestedInstance.id, owner.variants[0]!.id);
      const ownerInstance = addInstance(
        graph,
        owner.set.id,
        owner.variants[0]!.id,
      );
      graph.updateComponent(ownerInstance.id, 'componentProperties', {
        values: { 'swap-def': survivingTarget.set.id },
      });

      const container = createTestNode('frame');
      if (nested) {
        graph.addNode(container);
        graph.moveNode(target.set.id, container.id);
      }
      removeNodes(graph, [nested ? container.id : target.set.id]);

      expect(
        graph.getNode(owner.set.id)?.components.componentPropertyDefs,
      ).toBeUndefined();
      expect(
        graph.getNode(nestedInstance.id)?.components.componentPropertyRefs,
      ).toBeUndefined();
      expect(
        graph.getNode(ownerInstance.id)?.components.componentProperties,
      ).toBeUndefined();
      expectNativeSnapshotRoundTrip(graph);
    },
  );

  it('filters a deleted component set out of instance-swap preferred values', () => {
    const graph = createStandaloneSceneGraph();
    const deletedTarget = addSet(graph, 1);
    const survivingTarget = addSet(graph, 1);
    const owner = addSet(graph, 1);
    graph.updateComponent(owner.set.id, 'componentPropertyDefs', {
      definitions: [
        {
          id: 'swap-def',
          name: 'Icon',
          type: 'instanceSwap',
          defaultValue: survivingTarget.set.id,
          preferredValues: [deletedTarget.set.id, survivingTarget.set.id],
        },
      ],
    });

    removeNodes(graph, [deletedTarget.set.id]);

    expect(
      graph.getNode(owner.set.id)?.components.componentPropertyDefs
        ?.definitions[0]?.preferredValues,
    ).toEqual([survivingTarget.set.id]);
    expectNativeSnapshotRoundTrip(graph);
  });

  it('drops an instance-swap override whose target component set is deleted', () => {
    const graph = createStandaloneSceneGraph();
    const deletedTarget = addSet(graph, 1);
    const survivingTarget = addSet(graph, 1);
    const owner = addSet(graph, 1);
    graph.updateComponent(owner.set.id, 'componentPropertyDefs', {
      definitions: [
        {
          id: 'swap-def',
          name: 'Icon',
          type: 'instanceSwap',
          defaultValue: survivingTarget.set.id,
        },
      ],
    });
    const ownerInstance = addInstance(
      graph,
      owner.set.id,
      owner.variants[0]!.id,
    );
    graph.updateComponent(ownerInstance.id, 'componentProperties', {
      values: { 'swap-def': deletedTarget.set.id },
    });

    removeNodes(graph, [deletedTarget.set.id]);

    expect(
      graph.getNode(ownerInstance.id)?.components.componentProperties,
    ).toBeUndefined();
    expectNativeSnapshotRoundTrip(graph);
  });

  it('drops a canonical instance-swap override whose target component set is deleted', () => {
    const graph = createStandaloneSceneGraph();
    const deletedTarget = addSet(graph, 1);
    const survivingTarget = addSet(graph, 1);
    const owner = addSet(graph, 1);
    graph.updateComponent(owner.set.id, 'componentPropertyDefs', {
      definitions: [
        {
          id: 'swap-def',
          name: 'Icon',
          type: 'instanceSwap',
          defaultValue: survivingTarget.set.id,
        },
      ],
    });
    const ownerInstance = addInstance(
      graph,
      owner.set.id,
      owner.variants[0]!.id,
    );
    graph.updateComponent(ownerInstance.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'componentProperties',
            path: ['values', 'swap-def'],
          },
          value: { kind: 'value', value: deletedTarget.set.id },
        },
      ],
    });

    removeNodes(graph, [deletedTarget.set.id]);

    expect(
      graph.getNode(ownerInstance.id)?.components.instanceOverrides?.properties,
    ).toEqual([]);
    expectNativeSnapshotRoundTrip(graph);
  });

  it('discovers many dependent instances with a bounded number of full graph scans', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variants } = addSet(graph, 1);
    const child = createTestNode('rect');
    child.name = 'Tile';
    graph.addNode(child, variants[0]!.id);
    for (let index = 0; index < 32; index++) {
      addInstance(graph, set.id, variants[0]!.id);
    }
    let fullGraphScans = 0;
    let fullNameScans = 0;
    const instrumented = new Proxy(graph, {
      get(target, property) {
        if (property === 'getAllNodes') {
          return () => {
            fullGraphScans++;
            return target.getAllNodes();
          };
        }
        if (property === 'getNodeNames') {
          return () => {
            fullNameScans++;
            return target.getNodeNames();
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as SceneGraphLike;

    removeNodes(
      instrumented,
      [set.id],
      createTestComponentIndex(graph, PAGE_ID),
    );

    expect(fullGraphScans).toBeLessThanOrEqual(6);
    expect(fullNameScans).toBe(1);
    const children = [...graph.getAllNodes().values()].filter(
      (node) => node.type === 'rect',
    );
    expect(children.map((node) => node.name).sort()).toEqual(
      ['Rectangle', 'Tile']
        .flatMap((base) =>
          Array.from({ length: 32 }, (_, index) => `${base} ${index + 1}`),
        )
        .sort(),
    );
  });

  it('queues a dependent nested instance materialized by an earlier detach inside one write batch', () => {
    const graph = createStandaloneSceneGraph();
    const nestedSource = addSet(graph, 1);
    const outerSource = addSet(graph, 1);
    const nestedInOuter = addInstance(
      graph,
      nestedSource.set.id,
      nestedSource.variants[0]!.id,
    );
    graph.moveNode(nestedInOuter.id, outerSource.variants[0]!.id);
    const outerInstance = addInstance(
      graph,
      outerSource.set.id,
      outerSource.variants[0]!.id,
    );

    // Product deletion runs inside one workspace atomic. The outer detach adds
    // fresh clone nodes before the SceneGraph shadow is rebuilt, so this test
    // has to exercise the same batched read-after-write boundary.
    graph.batchUpdate(() => {
      removeNodes(graph, [outerSource.set.id, nestedSource.set.id]);
    });

    const detachedTree = [
      graph.getNode(outerInstance.id)!,
      ...graph.getDescendants(outerInstance.id),
    ];
    expect(detachedTree.every((node) => !hasComponent(node, 'instance'))).toBe(
      true,
    );
    expectNativeSnapshotRoundTrip(graph);
  });
});
