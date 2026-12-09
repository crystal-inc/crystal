import { afterEach, expect, it, vi } from 'vitest';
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
