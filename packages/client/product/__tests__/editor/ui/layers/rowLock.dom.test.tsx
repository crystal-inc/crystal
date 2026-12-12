import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { Layers } from '@/features/editor/ui/layers';
import { renderWithDoc } from '../../../_test-utils';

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

async function renderLayers() {
  const rendered = await renderWithDoc(
    <Layers.Provider>
      <Layers.Tree />
    </Layers.Provider>,
    {
      setup(doc) {
        const graph = doc.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({ ...createTestNode('rect'), id: 'card', name: 'Card' });
      },
    },
  );
  rendered.doc.undo.stopCapturing();
  return { ...rendered, graph: rendered.doc.getPages()[0]!.sceneGraph };
}

describe('Layers row padlock', () => {
  it('locks and unlocks the layer, one undo step each', async () => {
    const { user, doc, graph } = await renderLayers();
    const locked = () => graph.getNode('card')!.components.appearance.locked;
    const baseline = doc.undo.undoStackLength;

    await user.click(screen.getByRole('button', { name: 'Lock layer Card' }));
    await awaitWorkspaceActionsIdle(doc);
    expect(locked()).toBe(true);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    // The click acts on the layer; it does not select it.
    expect(useSelectionStore.getState().selection.targets.size).toBe(0);

    doc.undo.stopCapturing();
    await user.click(
      await screen.findByRole('button', { name: 'Unlock layer Card' }),
    );
    await awaitWorkspaceActionsIdle(doc);
    expect(locked()).toBe(false);
    expect(doc.undo.undoStackLength).toBe(baseline + 2);

    await doc.undo.undoAsync();
    await waitFor(() => expect(locked()).toBe(true));
  });
});
