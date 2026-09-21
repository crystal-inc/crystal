import { nodeSceneTarget } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, waitFor } from '@testing-library/react';
import { renderWithDoc } from '../../_test-utils';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

function ShortcutHost() {
  useToolShortcuts();
  return <div />;
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('auto-layout keyboard commands', () => {
  it('Shift+A wraps a shape, nests an existing layout, and Option+Shift+A removes only the outer layout', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup: (workspace) => {
        const graph = workspace.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({
          ...createNode('rect', {
            transform: { x: 10, y: 20, width: 80, height: 40, rotation: 0 },
          }),
          id: 'shape',
        });
        useSelectionStore.getState().select(nodeSceneTarget('shape'));
      },
    });
    const graph = doc.getPages()[0]!.sceneGraph;

    await user.keyboard('{Shift>}a{/Shift}');
    await waitFor(() => expect(graph.getNode('shape')?.parentId).not.toBeNull());
    const innerId = graph.getNode('shape')!.parentId!;
    expect(graph.getNode(innerId)?.components.children?.flexLayout).toBeTruthy();

    await user.keyboard('{Shift>}a{/Shift}');
    await waitFor(() => expect(graph.getNode(innerId)?.parentId).not.toBeNull());
    const outerId = graph.getNode(innerId)!.parentId!;
    expect(graph.getNode(outerId)?.components.children?.flexLayout).toBeTruthy();
    expect(graph.getNode(innerId)?.components.children?.flexLayout).toBeTruthy();

    await user.keyboard('{Alt>}{Shift>}a{/Shift}{/Alt}');
    await waitFor(() =>
      expect(graph.getNode(outerId)?.components.children?.flexLayout).toBeUndefined(),
    );
    expect(graph.getNode(innerId)?.components.children?.flexLayout).toBeTruthy();
  });
});
