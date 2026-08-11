import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { duplicateNodes } from '../../src/operations/duplicateNodes';
import { componentLayerId } from '../../src/scene/componentIdentity';
import { deepCloneSubtree } from '../../src/scene/componentHelpers';
import { createStandaloneSceneGraph } from '../../src/testing';

function componentFamily() {
  const graph = createStandaloneSceneGraph();
  const containerId = componentLayerId('logical-container');
  const labelId = componentLayerId('logical-label');
  const set = createNode('frame', {
    transform: { x: 0, y: 0, width: 300, height: 200, rotation: 0 },
    componentSet: { defaultVariantId: 'pending', variantAxes: [] },
  });
  graph.addNode(set);

  for (const name of ['Default', 'Hover']) {
    const variant = createNode('frame', {
      transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    variant.name = name;
    graph.addNode(variant, set.id);

    const container = createNode('frame', {
      transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
      componentLayer: { id: containerId },
    });
    graph.addNode(container, variant.id);

    const label = createNode('text', {
      transform: { x: 8, y: 8, width: 80, height: 24, rotation: 0 },
      componentLayer: { id: labelId },
    });
    graph.addNode(label, container.id);
  }

  const firstVariantId = graph.getChildIds(set.id)[0]!;
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: firstVariantId,
    variantAxes: [],
  });
  return { graph, set, containerId, labelId };
}

function logicalLayerIds(nodes: ReturnType<typeof deepCloneSubtree>) {
  return nodes.flatMap((node) =>
    node.components.componentLayer ? [node.components.componentLayer.id] : [],
  );
}

describe('component-aware clone modes', () => {
  it('variant cloning preserves every logical layer identity', () => {
    const { graph, set, containerId, labelId } = componentFamily();

    const clones = deepCloneSubtree(graph, set.id, 'variant');

    expect(logicalLayerIds(clones)).toEqual([
      containerId,
      labelId,
      containerId,
      labelId,
    ]);
  });

  it('independent cloning remaps every logical identity once for the whole subtree', () => {
    const { graph, set, containerId, labelId } = componentFamily();

    const [clonedSetId] = duplicateNodes(graph, [set.id]);
    const clones = [
      graph.getNode(clonedSetId!)!,
      ...graph.getDescendants(clonedSetId!),
    ];
    const ids = logicalLayerIds(clones);

    expect(ids).toHaveLength(4);
    expect(ids[0]).toBe(ids[2]);
    expect(ids[1]).toBe(ids[3]);
    expect(ids[0]).not.toBe(ids[1]);
    expect(ids).not.toContain(containerId);
    expect(ids).not.toContain(labelId);
  });

  it('independent cloning scopes equal persisted ids to their owning component family', () => {
    const graph = createStandaloneSceneGraph();
    const wrapper = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 200, rotation: 0 },
    });
    graph.addNode(wrapper);
    const sharedPersistedId = componentLayerId('valid-in-each-family');

    for (let index = 0; index < 2; index++) {
      const set = createNode('frame', {
        transform: { x: index * 200, y: 0, width: 180, height: 100, rotation: 0 },
        componentSet: { defaultVariantId: 'pending', variantAxes: [] },
      });
      graph.addNode(set, wrapper.id);
      const variant = createNode('frame', {
        transform: { x: 0, y: 0, width: 180, height: 100, rotation: 0 },
        componentVariant: { coordinates: {} },
      });
      graph.addNode(variant, set.id);
      const layer = createNode('rect', {
        transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
        componentLayer: { id: sharedPersistedId },
      });
      graph.addNode(layer, variant.id);
      graph.updateComponent(set.id, 'componentSet', {
        defaultVariantId: variant.id,
        variantAxes: [],
      });
    }

    const clones = deepCloneSubtree(graph, wrapper.id, 'independent');
    const clonedIds = logicalLayerIds(clones);

    expect(clonedIds).toHaveLength(2);
    expect(clonedIds[0]).not.toBe(sharedPersistedId);
    expect(clonedIds[1]).not.toBe(sharedPersistedId);
    expect(clonedIds[0]).not.toBe(clonedIds[1]);
  });
});
