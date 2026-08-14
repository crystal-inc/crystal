import { createInstanceNode } from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';

type TestSceneGraph = ReturnType<typeof createStandaloneSceneGraph>;

export function addSet(graph: TestSceneGraph, count = 2) {
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
  });
  graph.addNode(set);

  const variants = Array.from({ length: count }, (_, index) => {
    const variant = {
      ...createTestNode('frame', {
        componentVariant: { coordinates: {} },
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
  componentSetId: string,
  variantId: string,
) {
  const instance = createInstanceNode({
    transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 },
    componentSetId,
    variantId,
  });
  graph.addNode(instance);
  return instance;
}
