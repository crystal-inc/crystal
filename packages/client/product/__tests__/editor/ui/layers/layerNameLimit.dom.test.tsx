import { afterEach, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { MAX_NODE_NAME_LENGTH, createNode } from '@repo/engine/nodes';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { Layers } from '@/features/editor/ui/layers';
import { renderWithDoc } from '../../../_test-utils';

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

it('cuts a pasted layer name to the longest name a document holds', async () => {
  const { user, doc } = await renderWithDoc(
    <Layers.Provider>
      <Layers.Tree />
    </Layers.Provider>,
    {
      setup(d) {
        const graph = d.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({ ...createNode('rect'), id: 'card', name: 'Card' });
      },
    },
  );

  await user.dblClick(screen.getByRole('treeitem', { name: 'Card' }));
  const input = await screen.findByRole('textbox', { name: 'Layer name' });
  await user.clear(input);
  await user.paste('a'.repeat(MAX_NODE_NAME_LENGTH + 100));
  await user.keyboard('{Enter}');

  await waitFor(() =>
    expect(doc.getPages()[0]!.sceneGraph.getNode('card')!.name).toBe(
      'a'.repeat(MAX_NODE_NAME_LENGTH),
    ),
  );
});
