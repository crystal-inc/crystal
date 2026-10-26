import { afterEach, expect, it } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTargets } from '@repo/engine/scene';
import { renderWithDoc } from '../../../../../_test-utils';
import { CanvasContextMenu } from '@/features/editor/ui/editor/canvas/canvas-context-menu';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

function Menu() {
  return (
    <CanvasContextMenu.Root>
      <CanvasContextMenu.Trigger>
        <div>canvas surface</div>
      </CanvasContextMenu.Trigger>
      <CanvasContextMenu.Content>
        <CanvasContextMenu.LayerOrderItems />
      </CanvasContextMenu.Content>
    </CanvasContextMenu.Root>
  );
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

it('offers front and back actions without the single-step actions with shortcut hints and supports undo', async () => {
  const { doc, user } = await renderWithDoc(<Menu />, {
    setup(d) {
      const graph = d.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      for (const id of ['a', 'b', 'c'])
        graph.addNode({ ...createNode('rect'), id });
      useSelectionStore.setState({
        selection: createSceneSelection(nodeSceneTargets(['b'])),
      });
    },
  });
  const graph = doc.getPages()[0]!.sceneGraph;
  const baseline = doc.undo.undoStackLength;
  fireEvent.contextMenu(screen.getByText('canvas surface'));
  const front = screen.getByRole('menuitem', { name: /^Bring to front/ });
  expect(front.textContent).toContain(']');
  expect(screen.queryByRole('menuitem', { name: /^Bring forward/ })).toBeNull();
  expect(screen.queryByRole('menuitem', { name: /^Send backward/ })).toBeNull();
  expect(
    screen.getByRole('menuitem', { name: /^Send to back/ }).textContent,
  ).toContain('[');
  await user.click(front);
  await waitFor(() => expect(graph.getRootIds()).toEqual(['a', 'c', 'b']));
  expect(doc.undo.undoStackLength).toBe(baseline + 1);
  await act(async () => {
    doc.undo.undo();
  });
  expect(graph.getRootIds()).toEqual(['a', 'b', 'c']);
  fireEvent.contextMenu(screen.getByText('canvas surface'));
  await user.click(screen.getByRole('menuitem', { name: /^Send to back/ }));
  await waitFor(() => expect(graph.getRootIds()).toEqual(['b', 'a', 'c']));
});

it('does not offer layer reordering for a locked layer', async () => {
  await renderWithDoc(<Menu />, {
    setup(d) {
      const graph = d.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      graph.addNode({
        ...createNode('rect', { appearance: { locked: true } }),
        id: 'locked',
      });
      useSelectionStore.setState({
        selection: createSceneSelection(nodeSceneTargets(['locked'])),
      });
    },
  });
  fireEvent.contextMenu(screen.getByText('canvas surface'));
  expect(
    screen.queryByRole('menuitem', { name: /^Bring to front/ }),
  ).toBeNull();
});
