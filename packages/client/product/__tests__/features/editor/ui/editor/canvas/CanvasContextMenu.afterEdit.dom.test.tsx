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
        <CanvasContextMenu.ConvertToSectionItem />
        <CanvasContextMenu.ConvertToFrameItem />
        <CanvasContextMenu.AutoLayoutItem />
      </CanvasContextMenu.Content>
    </CanvasContextMenu.Root>
  );
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

async function openedOnFrame() {
  const rendered = await renderWithDoc(<Menu />, {
    setup(d) {
      const graph = d.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      graph.addNode({ ...createNode('frame'), id: 'card' });
      useSelectionStore.setState({
        selection: createSceneSelection(nodeSceneTargets(['card'])),
      });
    },
  });
  const graph = rendered.doc.getPages()[0]!.sceneGraph;
  return { ...rendered, graph };
}

const surface = () => screen.getByText('canvas surface');
const closed = () =>
  waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
/** The rows by their label, without the shortcut written after it. */
const offered = () =>
  [
    'Convert to section',
    'Convert to frame',
    'Add auto layout',
    'Remove auto layout',
  ].filter((label) =>
    screen
      .getAllByRole('menuitem')
      .some((item) => item.textContent.startsWith(label)),
  );

it('offers what the selected frame can do now, not when it was selected', async () => {
  const { doc, user, graph } = await openedOnFrame();
  fireEvent.contextMenu(surface());
  expect(offered()).toEqual(['Convert to section', 'Add auto layout']);

  await user.click(screen.getByRole('menuitem', { name: /^Add auto layout/ }));
  await waitFor(() =>
    expect(graph.getNode('card')!.components.children?.flexLayout).toBeTruthy(),
  );
  await closed();
  fireEvent.contextMenu(surface());
  expect(offered()).toContain('Remove auto layout');
  expect(offered()).not.toContain('Add auto layout');
  await user.click(
    screen.getByRole('menuitem', { name: /^Remove auto layout/ }),
  );
  await closed();

  fireEvent.contextMenu(surface());
  await user.click(
    screen.getByRole('menuitem', { name: /^Convert to section/ }),
  );
  await waitFor(() => expect(graph.getNode('card')!.type).toBe('section'));
  await closed();
  fireEvent.contextMenu(surface());
  expect(offered()).toContain('Convert to frame');
  expect(offered()).not.toContain('Convert to section');
  await user.keyboard('{Escape}');
  await closed();

  await act(async () => {
    doc.undo.undo();
  });
  expect(graph.getNode('card')!.type).toBe('frame');
  fireEvent.contextMenu(surface());
  expect(offered()).toContain('Convert to section');
});

it('stays closed without a selected layer', async () => {
  const { graph } = await openedOnFrame();
  act(() => graph.removeNode('card'));
  fireEvent.contextMenu(surface());
  expect(screen.queryByRole('menu')).toBeNull();
  act(() => useSelectionStore.setState({ selection: createSceneSelection() }));
  fireEvent.contextMenu(surface());
  expect(screen.queryByRole('menu')).toBeNull();
});
