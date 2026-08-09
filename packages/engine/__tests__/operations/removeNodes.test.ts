import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createInstanceNode, hasComponent } from '@repo/engine/nodes';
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

function addSet(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  count = 2,
) {
  const set = createTestNode('frame', {
    component: { isComponent: true },
    componentSet: { defaultVariantId: 'placeholder' },
  });
  graph.addNode(set);

  const variants = Array.from({ length: count }, (_, index) => {
    const variant = {
      ...createTestNode('frame', {
        component: { isComponent: true },
        children: { clipContent: index % 2 === 0 },
      }),
      name: `Variant ${index + 1}`,
    };
    graph.addNode(variant, set.id);
    const child = createTestNode('rect');
    graph.addNode(child, variant.id);
    return variant;
  });
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: variants[0]!.id,
  });
  return { set, variants };
}

function addInstance(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  mainComponentId: string,
  activeVariantId: string,
) {
  const instance = createInstanceNode({
    transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 },
    mainComponentId,
    activeVariantId,
  });
  graph.addNode(instance);
  return instance;
}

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
      component: { isComponent: true },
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

  it('queues a dependent nested instance materialized by an earlier detach', () => {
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

    removeNodesPreservingComponentInstances(graph, [
      outerSource.set.id,
      nestedSource.set.id,
    ]);

    const detachedTree = [
      graph.getNode(outerInstance.id)!,
      ...graph.getDescendants(outerInstance.id),
    ];
    expect(detachedTree.every((node) => !hasComponent(node, 'instance'))).toBe(
      true,
    );
    expectNativeSnapshotRoundTrip(graph);
  });

  it('leaves no dangling instance or ComponentSet references for generated variant deletions', () => {
    const scenario = fc.integer({ min: 1, max: 4 }).chain((variantCount) =>
      fc.record({
        variantCount: fc.constant(variantCount),
        assignments: fc.array(fc.integer({ min: 0, max: variantCount - 1 }), {
          maxLength: 8,
        }),
        deletedIndices: fc.uniqueArray(
          fc.integer({ min: 0, max: variantCount - 1 }),
          { minLength: 1, maxLength: variantCount },
        ),
      }),
    );

    fc.assert(
      fc.property(scenario, ({ variantCount, assignments, deletedIndices }) => {
        const graph = createStandaloneSceneGraph();
        const { set, variants } = addSet(graph, variantCount);
        const instances = assignments.map((variantIndex) => ({
          node: addInstance(graph, set.id, variants[variantIndex]!.id),
          variantIndex,
        }));

        removeNodesPreservingComponentInstances(
          graph,
          deletedIndices.map((index) => variants[index]!.id),
        );

        for (const { node, variantIndex } of instances) {
          const current = graph.getNode(node.id)!;
          if (deletedIndices.includes(variantIndex)) {
            expect(hasComponent(current, 'instance')).toBe(false);
            continue;
          }
          expect(hasComponent(current, 'instance')).toBe(true);
          const link = current.components.instance!;
          expect(graph.getNode(link.mainComponentId)).toBeDefined();
          expect(graph.getNode(link.activeVariantId)).toBeDefined();
        }

        const survivingVariants = variants.filter(
          (_variant, index) => !deletedIndices.includes(index),
        );
        const currentSet = graph.getNode(set.id);
        if (survivingVariants.length === 0) {
          expect(currentSet).toBeUndefined();
        } else {
          expect(currentSet).toBeDefined();
          const defaultId =
            currentSet!.components.componentSet!.defaultVariantId;
          expect(survivingVariants.map(({ id }) => id)).toContain(defaultId);
          expect(graph.getNode(defaultId)?.parentId).toBe(set.id);
        }
      }),
    );
  });
});
