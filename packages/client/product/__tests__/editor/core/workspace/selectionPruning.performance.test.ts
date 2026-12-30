import { afterEach, expect, it, vi } from 'vitest';
import { createInstanceNode } from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import {
  createSceneSelection,
  sceneSelectionTargets,
} from '@/features/editor/core/selection/sceneSelection';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { attachSelectionPruning } from '@/features/editor/core/workspace/selectionPruning';

afterEach(() => {
  useSelectionStore.setState({
    selection: createSceneSelection(),
    hoveredTarget: null,
  });
});

it('does not scan a large ordinary selection on an unrelated transform write', () => {
  const graph = createStandaloneSceneGraph();
  const count = 2_000;
  graph.addNode({ ...createTestNode('frame'), id: 'parent' });
  graph.batchUpdate(() => {
    for (let index = 0; index < count; index += 1) {
      graph.addNode(
        { ...createTestNode('rect'), id: `node-${index}` },
        'parent',
      );
    }
  });
  useSelectionStore.setState({
    selection: createSceneSelection(
      Array.from({ length: count }, (_, index) => ({
        kind: 'node' as const,
        nodeId: `node-${index}`,
      })),
    ),
  });
  const unsubscribe = attachSelectionPruning({
    pageId: 'page',
    sceneGraph: graph,
    components: createTestComponentIndex(graph, 'page'),
  });
  const getNode = vi.spyOn(graph, 'getNode');
  graph.updateComponent('parent', 'transform', { x: 1 });
  expect(getNode).not.toHaveBeenCalled();

  getNode.mockClear();
  graph.updateComponent('parent', 'appearance', { opacity: 0.5 });
  // The non-transform reconciliation checks each ordinary node once, without
  // following its parent chain or constructing world geometry.
  expect(getNode).toHaveBeenCalledTimes(count);
  expect(
    sceneSelectionTargets(useSelectionStore.getState().selection),
  ).toHaveLength(count);
  unsubscribe();
  getNode.mockRestore();
});

it('lays out no selected instance to see that it is still there', () => {
  const graph = createStandaloneSceneGraph();
  const set = {
    ...createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  };
  const variant = {
    ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
    id: 'variant',
  };
  const ids = ['first', 'second', 'third'];
  graph.batchUpdate(() => {
    graph.addNode(set);
    graph.addNode(variant, set.id);
    for (const id of ids)
      graph.addNode({
        ...createInstanceNode({
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
          componentSetId: set.id,
          variantId: variant.id,
        }),
        id,
      });
  });
  useSelectionStore.setState({
    selection: createSceneSelection(
      ids.map((nodeId) => ({ kind: 'node' as const, nodeId })),
    ),
  });
  const components = createTestComponentIndex(graph, 'page');
  const unsubscribe = attachSelectionPruning({
    pageId: 'page',
    sceneGraph: graph,
    components,
  });
  const drawsVariant = vi.spyOn(components, 'getVariant');

  graph.addNode({ ...createTestNode('rect'), id: 'other' });
  expect(drawsVariant).not.toHaveBeenCalled();

  graph.removeNode('second');
  expect(sceneSelectionTargets(useSelectionStore.getState().selection)).toEqual(
    [
      { kind: 'node', nodeId: 'first' },
      { kind: 'node', nodeId: 'third' },
    ],
  );
  unsubscribe();
});
