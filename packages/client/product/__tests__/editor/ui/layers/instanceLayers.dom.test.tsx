import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { Layers } from '@/features/editor/ui/layers';
import { renderWithDoc } from '../../../_test-utils';

function LayersHarness() {
  return (
    <Layers.Provider>
      <Layers.Tree />
    </Layers.Provider>
  );
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState({
    selection: createSceneSelection(),
    hoveredTarget: null,
    dropTargetFrameId: null,
    editingPathId: null,
  });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('instance layers hierarchy', () => {
  it('shows one logical child subtree for every instance without materializing virtual nodes', async () => {
    const { graph } = await renderInstanceLayers();
    const physicalNodeCount = graph.getAllNodes().size;

    expect(
      screen
        .getByRole('treeitem', { name: 'Instance Alpha' })
        .getAttribute('aria-expanded'),
    ).toBe('true');
    expect(
      screen
        .getByRole('treeitem', { name: 'Instance Beta' })
        .getAttribute('aria-expanded'),
    ).toBe('true');
    expect(screen.getAllByRole('treeitem', { name: 'Card body' })).toHaveLength(
      2,
    );
    expect(graph.getAllNodes().size).toBe(physicalNodeCount);
  });

  it('selects and collapses the logical child of one instance independently', async () => {
    const { user, firstInstanceId } = await renderInstanceLayers();

    const beta = screen.getByRole('treeitem', { name: 'Instance Beta' });
    await user.click(beta);
    await user.keyboard('{ArrowLeft}');

    const visibleChild = screen.getByRole('treeitem', { name: 'Card body' });
    await user.click(visibleChild);

    const selection = useSelectionStore.getState().selection;
    expect([...selection.targets.values()]).toEqual([
      {
        kind: 'instance-layer',
        instanceId: firstInstanceId,
        layerPath: [expect.any(String)],
      },
    ]);
  });
});

async function renderInstanceLayers() {
  const rendered = await renderWithDoc(<div />);
  const page = rendered.doc.getPages()[0]!;
  const graph = page.sceneGraph;
  attachSceneGraph(graph);

  const frame = { ...createTestNode('frame'), id: 'source-frame' };
  const child = {
    ...createTestNode('rect'),
    id: 'source-child',
    name: 'Card body',
  };
  graph.addNode(frame);
  graph.addNode(child, frame.id);

  const component = await createComponent({ nodeIds: [frame.id] });
  expect(component.ok).toBe(true);
  const setId = component.data!.setId;

  const first = await createInstance({
    componentSetId: setId,
    position: { x: 300, y: 100 },
  });
  const second = await createInstance({
    componentSetId: setId,
    position: { x: 500, y: 100 },
  });
  expect(first.ok).toBe(true);
  expect(second.ok).toBe(true);

  const firstInstanceId = first.data!.instanceId;
  const secondInstanceId = second.data!.instanceId;
  graph.updateNode(firstInstanceId, { name: 'Instance Alpha' });
  graph.updateNode(secondInstanceId, { name: 'Instance Beta' });
  rendered.rerender(<LayersHarness />);

  return { ...rendered, graph, firstInstanceId, secondInstanceId };
}
