import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createInstanceNode, hasComponent } from '@repo/engine/nodes';
import { removeNodesPreservingComponentInstances } from '@repo/engine/operations';
import { createStandaloneSceneGraph, createTestNode } from '@repo/engine/testing';

function addSet(graph: ReturnType<typeof createStandaloneSceneGraph>, count = 2) {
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

describe('removeNodesPreservingComponentInstances', () => {
  it('detaches an instance of a deleted variant without switching it to a survivor', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variants } = addSet(graph);
    const instance = addInstance(graph, set.id, variants[0]!.id);

    removeNodesPreservingComponentInstances(graph, [variants[0]!.id]);

    expect(graph.getNode(variants[0]!.id)).toBeUndefined();
    expect(graph.getNode(set.id)?.components.componentSet?.defaultVariantId).toBe(
      variants[1]!.id,
    );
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
          const defaultId = currentSet!.components.componentSet!.defaultVariantId;
          expect(survivingVariants.map(({ id }) => id)).toContain(defaultId);
          expect(graph.getNode(defaultId)?.parentId).toBe(set.id);
        }
      }),
    );
  });
});
