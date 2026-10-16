import { describe, expect, it, vi } from 'vitest';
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
import type { ComponentIndexReader } from '@repo/engine/scene';
import type { SceneGraphLike } from '@repo/engine/scene';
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
  it('publishes empty-group cleanup together after removing disjoint selected children', () => {
    const graph = createStandaloneSceneGraph();
    const groups = Array.from({ length: 100 }, () => createTestNode('group'));
    const children = groups.map(() => createTestNode('rect'));
    graph.batchUpdate(() => {
      for (let i = 0; i < groups.length; i++) {
        graph.addNode(groups[i]!);
        graph.addNode(children[i]!, groups[i]!.id);
      }
    });
    const publishedGroupCounts: number[] = [];
    const unsubscribe = graph.subscribeAll(() => {
      publishedGroupCounts.push(
        groups.filter(({ id }) => graph.getNode(id)).length,
      );
    });
    try {
      removeNodes(
        graph,
        children.map(({ id }) => id),
      );
      expect(publishedGroupCounts.length).toBeLessThanOrEqual(2);
      expect(
        publishedGroupCounts.every(
          (count) => count === groups.length || count === 0,
        ),
      ).toBe(true);
      expect(graph.getAllNodes().size).toBe(0);
    } finally {
      unsubscribe();
      graph.destroy();
    }
  });

  it('publishes one complete removal for multiple selected roots', () => {
    const graph = createStandaloneSceneGraph();
    const nodes = Array.from({ length: 100 }, () => createTestNode('rect'));
    graph.batchUpdate(() => {
      for (const node of nodes) graph.addNode(node);
    });
    const observed = vi.fn();
    const unsubscribe = graph.subscribeAll(observed);
    try {
      removeNodes(
        graph,
        nodes.map(({ id }) => id),
      );
      expect(observed).toHaveBeenCalledOnce();
      expect(graph.getAllNodes().size).toBe(0);
    } finally {
      unsubscribe();
      graph.destroy();
    }
  });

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

  it('removes an instance-swap definition whose default target is deleted', () => {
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

    removeNodes(graph, [target.set.id]);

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
  });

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
