import { createInstanceNode } from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';

type TestSceneGraph = ReturnType<typeof createStandaloneSceneGraph>;

export function addSet(graph: TestSceneGraph, count = 2) {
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
    graph.addNode(createTestNode('rect'), variant.id);
    return variant;
  });
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: variants[0]!.id,
  });
  return { set, variants };
}

export function addInstance(
  graph: TestSceneGraph,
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
