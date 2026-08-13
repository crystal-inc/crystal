import { afterEach, describe, expect, it } from 'vitest';
import { createInstanceNode } from '@repo/engine/nodes';
import {
  componentLayerId,
  type SceneTarget,
} from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  createSceneSelection,
  sceneSelectionTargets,
} from '@/features/editor/core/selection/sceneSelection';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { attachSelectionPruning } from '@/features/editor/core/workspace/selectionPruning';

const cleanups: Array<() => void | Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  useSelectionStore.setState({
    selection: createSceneSelection(),
    hoveredTarget: null,
  });
});

async function instanceLayerFixture(selectionScopeActive = true) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `selection-pruning-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const layerId = componentLayerId('label');
  const set = {
    ...createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant-a', variantAxes: [] },
    }),
    id: 'component-set',
  };
  const variantA = {
    ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
    id: 'variant-a',
  };
  const variantB = {
    ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
    id: 'variant-b',
  };
  const sourceLayer = {
    ...createTestNode('text', { componentLayer: { id: layerId } }),
    id: 'source-label',
  };
  const instance = {
    ...createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variantA.id,
    }),
    id: 'instance',
  };

  await doc.atomic('Seed component variants', () => {
    graph.addNode(set);
    graph.addNode(variantA, set.id);
    graph.addNode(variantB, set.id);
    graph.addNode(sourceLayer, variantA.id);
    graph.addNode(instance);
  });

  const target: SceneTarget = {
    kind: 'instance-layer',
    instanceId: instance.id,
    layerPath: [layerId],
  };
  const unsubscribe = attachSelectionPruning({
    pageId: page.id,
    sceneGraph: graph,
    components: doc.componentIndex,
    isSelectionScope: () => selectionScopeActive,
  });
  cleanups.push(unsubscribe, () => doc.destroy());
  useSelectionStore.setState({
    selection: createSceneSelection([target]),
    hoveredTarget: target,
  });

  return { doc, graph, page, variantB, sourceLayer, instance, target };
}

describe('selection pruning', () => {
  it('does not reconcile selection against an inactive page scope', async () => {
    const { graph, sourceLayer, target } = await instanceLayerFixture(false);

    graph.removeNode(sourceLayer.id);

    const selection = useSelectionStore.getState();
    expect(sceneSelectionTargets(selection.selection)).toEqual([target]);
    expect(selection.hoveredTarget).toEqual(target);
  });

  it('prunes an exact instance-layer target when its source layer is deleted', async () => {
    const { graph, sourceLayer } = await instanceLayerFixture();

    graph.removeNode(sourceLayer.id);

    const selection = useSelectionStore.getState();
    expect(sceneSelectionTargets(selection.selection)).toEqual([]);
    expect(selection.hoveredTarget).toBeNull();
  });

  it('prunes an exact instance-layer target after switching to a variant without its path', async () => {
    const { graph, variantB, instance } = await instanceLayerFixture();

    graph.updateComponent(instance.id, 'instance', {
      variantId: variantB.id,
    });

    const selection = useSelectionStore.getState();
    expect(sceneSelectionTargets(selection.selection)).toEqual([]);
    expect(selection.hoveredTarget).toBeNull();
  });
});
