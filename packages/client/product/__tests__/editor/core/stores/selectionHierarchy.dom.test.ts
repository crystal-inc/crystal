import { afterEach, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTargets, sceneTargetKey } from '@repo/engine/scene';
import { selectedNodeIdsEligibility } from '@repo/renderer/selection';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

afterEach(() => {
  useSelectionStore.getState().clearSelection();
  useSceneStore.setState({ graph: null });
});

function hierarchy() {
  const graph = WorkspaceTesting.createStandaloneSceneGraph();
  graph.addNode({ ...createTestNode('frame'), id: 'outer' });
  graph.addNode({ ...createTestNode('rect'), id: 'child' }, 'outer');
  graph.addNode({ ...createTestNode('rect'), id: 'sibling' });
  useSceneStore.setState({ graph });
  return graph;
}

it('the canvas provider and command projection read the same normalized targets', () => {
  hierarchy();
  const provider = createStateProvider();
  provider.select(nodeSceneTargets(['child', 'outer', 'sibling']));
  const selection = provider.getSelection();
  expect([...selection.targets.values()]).toEqual(
    nodeSceneTargets(['outer', 'sibling']),
  );
  expect(selectedNodeIdsEligibility(selection)).toEqual({
    eligible: true,
    values: ['outer', 'sibling'],
  });
});

it('history restoration normalizes ancestors before the canvas reads them, while preserving deep siblings', () => {
  const graph = hierarchy();
  graph.addNode({ ...createTestNode('rect'), id: 'other-child' }, 'outer');
  const provider = createStateProvider();
  const restore = (ids: string[]) => {
    const targets = nodeSceneTargets(ids);
    // Undo/redo use this same history-owned selection restoration boundary.
    useSelectionStore.getState().restoreSelection({
      targets, primaryKey: sceneTargetKey(targets[0]!),
    });
    return [...provider.getSelection().targets.values()];
  };
  expect(restore(['child', 'outer'])).toEqual(nodeSceneTargets(['outer']));
  expect(restore(['child', 'other-child'])).toEqual(nodeSceneTargets(['child', 'other-child']));
  expect(restore(['child', 'outer'])).toEqual(nodeSceneTargets(['outer']));
});

it('moving the normalized selection reparents the ancestor once and preserves its child hierarchy', async () => {
  const { setCurrentDoc } =
    await import('@/features/editor/core/engine/currentDoc');
  const { moveFromSelection } =
    await import('@/features/editor/core/operations/interactive/moveFromSelection');
  const { getWorldTransform } = await import('@repo/engine/geometry');
  const doc = await WorkspaceTesting.open({
    workspaceId: `selection-move-${crypto.randomUUID()}`,
  });
  try {
    setCurrentDoc(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    useSceneStore.setState({ graph });
    await doc.atomic('Seed nested selection', () => {
      graph.addNode({
        ...createTestNode('frame', {
          transform: { x: 100, y: 50, width: 200, height: 200, rotation: 0 },
        }),
        id: 'outer',
      });
      graph.addNode({ ...createTestNode('frame'), id: 'inner' }, 'outer');
      graph.addNode({ ...createTestNode('rect'), id: 'child' }, 'inner');
      graph.addNode({
        ...createTestNode('frame', {
          transform: { x: 500, y: 300, width: 400, height: 400, rotation: 0 },
        }),
        id: 'destination',
      });
    });
    const before = getWorldTransform(graph, 'child');
    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets(['outer', 'child']));

    await moveFromSelection('outer', 'destination', 0);

    expect(graph.getNode('outer')!.parentId).toBe('destination');
    expect(graph.getNode('child')!.parentId).toBe('inner');
    expect(graph.getChildIds('destination')).toEqual(['outer']);
    expect(getWorldTransform(graph, 'child')).toEqual(before);
  } finally {
    setCurrentDoc(null);
    await doc.destroy();
  }
});
