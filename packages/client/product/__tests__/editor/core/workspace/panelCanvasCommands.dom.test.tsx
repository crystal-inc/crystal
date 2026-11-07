import type { ReactNode } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTargets } from '@repo/engine/scene';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithDoc } from '@test/_test-utils';
import { pickFiles } from '@test/_setup/clientHost';
import { EditorZoomControl } from '@/features/editor/templates/primary/InspectorControls';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { PageCanvas } from '@/features/editor/ui/editor/components/PageCanvas';

// Keep real PageCanvas composition, operations and Focus UI, without starting
// the native renderer or its native drop and text editing overlays in jsdom.
vi.mock('@/features/editor/ui/editor/components/CanvasRoot', () => ({
  EditorCanvasRoot: ({ children }: { children: ReactNode }) => (
    <section aria-label='Page canvas'>{children}</section>
  ),
}));
vi.mock('@/features/editor/ui/editor/canvas/EditorDropOverlay', () => ({
  EditorDropOverlay: () => null,
}));
vi.mock('@/features/text-editor/TextEditorOverlay', () => ({
  TextEditorOverlay: () => null,
}));

afterEach(() => {
  cleanup();
  useSelectionStore.getState().clearSelection();
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  useViewportStore.getState().resetViewport();
});

function Shortcuts() {
  useToolShortcuts();
  return null;
}

async function renderPagePanel() {
  const space = createEditorSpace();
  const viewId = 'sketches-canvas';
  const mainNode = createNode('rect');
  const frame = createNode('frame', {
    transform: { x: 10, y: 10, width: 160, height: 120, rotation: 0 },
  });
  let owned: ReturnType<typeof createPageCanvasSession>;
  function Fixture() {
    return (
      <EditorSpaceProvider space={space}>
        <Shortcuts />
        <EditorZoomControl />
        <PageCanvas owned={owned} />
      </EditorSpaceProvider>
    );
  }
  const { doc, user } = await renderWithDoc(<Fixture />, {
    setup(document) {
      const main = document.getPages()[0]!;
      attachSceneGraph(main.sceneGraph);
      main.sceneGraph.addNode(mainNode);
      useSelectionStore
        .getState()
        .setSelection(nodeSceneTargets([mainNode.id]));
      const pageId = document.addPage('Sketches');
      const page = document.getPage(pageId)!;
      page.sceneGraph.addNode(frame);
      owned = createPageCanvasSession(
        document,
        page,
        {
          viewId,
          paneId: 'space-1',
          resource: { kind: 'canvas', key: pageId },
        },
        () => space.getFocusedViewId() === viewId,
      );
      owned.session.binding.state.viewportSize.getState().setSize(800, 600);
      owned.session.binding.state.viewport.getState().setViewport({ scale: 2 });
      owned.session.binding.state.selection
        .getState()
        .setSelection(nodeSceneTargets([frame.id]));
    },
  });
  return { doc, user, frame, mainNode, ports: owned!.session.binding.state };
}

it('groups the focused Page selection with the keyboard shortcut', async () => {
  const { doc, frame, mainNode, ports } = await renderPagePanel();
  fireEvent.keyDown(window, { key: 'g', ctrlKey: true, metaKey: true });

  const graph = ports.scene.getState().graph!;
  await waitFor(() => {
    const groupId = graph.getNode(frame.id)?.parentId;
    expect(groupId && graph.getNode(groupId)?.type).toBe('group');
  });
  expect(doc.getPages()[0]!.sceneGraph.getRootIds()).toEqual([mainNode.id]);
});

it('opens the Page context menu and edits that page', async () => {
  const { doc, frame, mainNode, ports, user } = await renderPagePanel();
  fireEvent.contextMenu(screen.getByRole('region', { name: 'Page canvas' }));
  await user.click(
    await screen.findByRole('menuitem', { name: /^Wrap in group/ }),
  );

  const graph = ports.scene.getState().graph!;
  await waitFor(() => {
    const groupId = graph.getNode(frame.id)?.parentId;
    expect(groupId && graph.getNode(groupId)?.type).toBe('group');
  });
  expect(doc.getPages()[0]!.sceneGraph.getRootIds()).toEqual([mainNode.id]);
});

it('opens the image picker from a focused Page when Main is not mounted', async () => {
  pickFiles.mockClear();
  await renderPagePanel();

  fireEvent.keyDown(window, {
    key: 'k',
    ctrlKey: true,
    metaKey: true,
    shiftKey: true,
  });

  expect(pickFiles).toHaveBeenCalledOnce();
});

it('opens Focus in the selected Page canvas', async () => {
  await renderPagePanel();
  fireEvent.keyDown(window, { key: 'f', altKey: true });
  expect(
    screen
      .getByRole('region', { name: 'Page canvas' })
      .contains(await screen.findByRole('toolbar', { name: 'Focus' })),
  ).toBe(true);
});

it('shows and adjusts the focused Page camera from view options', async () => {
  const { ports } = await renderPagePanel();
  const previousMainScale = useViewportStore.getState().scale;
  fireEvent.click(
    screen.getByRole('button', { name: 'Open view options, 200%' }),
  );
  const fitSelection = screen.getByRole('button', {
    name: 'Fit selection',
  }) as HTMLButtonElement;
  expect(fitSelection.disabled).toBe(false);
  act(() => ports.selection.getState().clearSelection());
  expect(fitSelection.disabled).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: 'Zoom to 100%' }));
  expect(ports.viewport.getState().scale).toBe(1);
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  expect(ports.viewport.getState().scale).toBeGreaterThan(1);
  fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
  expect(ports.viewport.getState().scale).toBe(1);
  vi.useFakeTimers({
    toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame'],
  });
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Fit canvas' }));
    act(() => vi.advanceTimersByTime(250));
    expect(ports.viewport.getState().scale).toBe(2);
  } finally {
    vi.useRealTimers();
  }
  expect(useViewportStore.getState().scale).toBe(previousMainScale);
});
