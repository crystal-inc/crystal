import { describe, expect, it } from 'vitest';
import { hasComponent } from '@repo/engine/nodes';
import { removeNodesPreservingComponentInstances } from '@repo/engine/operations';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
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

describe('removeNodesPreservingComponentInstances', () => {
  it('detaches an instance of a deleted variant without switching it to a survivor', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variants } = addSet(graph);
    const instance = addInstance(graph, set.id, variants[0]!.id);

    removeNodesPreservingComponentInstances(graph, [variants[0]!.id]);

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

    removeNodesPreservingComponentInstances(graph, [set.id]);

    expect(graph.getNode(set.id)).toBeUndefined();
    for (const id of [first.id, second.id]) {
      const preserved = graph.getNode(id)!;
      expect(hasComponent(preserved, 'instance')).toBe(false);
      expect(graph.getChildren(id)).toHaveLength(1);
    }
  });

  it('detaches an instance before deleting a standalone component', () => {
    const graph = createStandaloneSceneGraph();
    const component = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
    });
    graph.addNode(component);
    graph.addNode(createTestNode('rect'), component.id);
    const instance = addInstance(graph, component.id, component.id);

    removeNodesPreservingComponentInstances(graph, [component.id]);

    expect(graph.getNode(component.id)).toBeUndefined();
    expect(hasComponent(graph.getNode(instance.id)!, 'instance')).toBe(false);
    expect(graph.getChildren(instance.id)).toHaveLength(1);
  });

  it('does not preserve an instance that is itself included in the deletion', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variants } = addSet(graph, 1);
    const instance = addInstance(graph, set.id, variants[0]!.id);

    removeNodesPreservingComponentInstances(graph, [set.id, instance.id]);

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

    removeNodesPreservingComponentInstances(graph, [target.set.id]);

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

    removeNodesPreservingComponentInstances(graph, [deletedTarget.set.id]);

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

    removeNodesPreservingComponentInstances(graph, [deletedTarget.set.id]);

    expect(
      graph.getNode(ownerInstance.id)?.components.componentProperties,
    ).toBeUndefined();
    expectNativeSnapshotRoundTrip(graph);
  });

  it('discovers many dependent instances with a bounded number of full graph scans', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variants } = addSet(graph, 1);
    for (let index = 0; index < 32; index++) {
      addInstance(graph, set.id, variants[0]!.id);
    }
    let fullGraphScans = 0;
    const instrumented = new Proxy(graph, {
      get(target, property) {
        if (property === 'getAllNodes') {
          return () => {
            fullGraphScans++;
            return target.getAllNodes();
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as SceneGraphLike;

    removeNodesPreservingComponentInstances(instrumented, [set.id]);

    expect(fullGraphScans).toBeLessThanOrEqual(6);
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
      removeNodesPreservingComponentInstances(graph, [
        outerSource.set.id,
        nestedSource.set.id,
      ]);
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
