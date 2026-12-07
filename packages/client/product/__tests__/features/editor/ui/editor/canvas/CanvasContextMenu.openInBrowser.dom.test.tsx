import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import type { ReactNode } from 'react';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithDoc } from '../../../../../_test-utils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { save } from '../../../../../_setup/clientHost';
import {
  installEmbeddedBrowserFixture,
  EmbeddedBrowserPaneProbe,
} from '../../../../../_embeddedBrowserFixture';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { EditorCanvas } from '@/features/editor/ui/editor/components/Canvas';

vi.mock('@/features/editor/ui/editor/components/CanvasRoot', () => ({
  EditorCanvasRoot: ({ children }: { children: ReactNode }) => (
    <div>
      canvas surface
      {children}
    </div>
  ),
}));
vi.mock('@/features/agent/ui/AgentCanvasOverlay', () => ({
  AgentCanvasOverlay: () => null,
}));
// Like the agent overlay and the comment layer, the import veil reads a canvas session this menu test does not mount.
vi.mock('@/features/editor/ui/editor/components/ImportSkeletonOverlay', () => ({
  ImportSkeletonOverlay: () => null,
}));
vi.mock('@/features/editor/ui/editor/canvas/EditorImagePlacer', () => ({
  EditorImagePlacer: () => null,
}));
vi.mock('@/features/text-editor/TextEditorOverlay', () => ({
  TextEditorOverlay: () => null,
}));
// The animation overlay needs a live canvas session, unlike this menu fixture.
vi.mock('@/features/editor/ui/editor/components/ImportSkeletonOverlay', () => ({
  ImportSkeletonOverlay: () => null,
}));
vi.mock('@/features/comments/ui/CommentLayer', () => ({
  CommentLayer: () => null,
}));
afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

it.skipIf(!SPACES_ENABLED)(
  'opens a selected frame from its context menu without saving an export',
  async () => {
    const browser = installEmbeddedBrowserFixture();
    save.mockClear();
    const { doc, user } = await renderWithDoc(
      <EditorSpaceProvider>
        <EmbeddedBrowserPaneProbe />
        <EditorCanvas />
      </EditorSpaceProvider>,
      {
        setup: (workspace) => {
          const graph = workspace.getPages()[0]!.sceneGraph;
          attachSceneGraph(graph);
          graph.addNode({
            ...createNode('frame'),
            id: 'frame',
            name: 'Frame from menu',
          });
          useSelectionStore.getState().select(nodeSceneTarget('frame'));
        },
      },
    );
    const graph = doc.getPages()[0]!.sceneGraph;
    const version = graph.getVersion();
    fireEvent.contextMenu(screen.getByText('canvas surface'));
    expect(screen.queryByRole('menuitem', { name: 'Export HTML…' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Open in browser' }));
    await waitFor(() =>
      expect(browser.create).toHaveBeenCalledWith(
        expect.objectContaining({
          initialHtml: expect.objectContaining({
            html: expect.stringContaining('<title>Frame from menu</title>'),
          }),
        }),
      ),
    );
    expect(screen.getByLabelText('Browser pane').textContent).toBe(
      'Frame from menu',
    );
    expect(browser.openExternal).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(graph.getVersion()).toBe(version);
    await user.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(browser.close).toHaveBeenCalledOnce();
    browser.restore();
  },
);

it('does not offer Focus or browser preview without an embedded browser', async () => {
  await renderWithDoc(
    <EditorSpaceProvider>
      <EditorCanvas />
    </EditorSpaceProvider>,
    {
      setup: (workspace) => {
        const graph = workspace.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({ ...createNode('frame'), id: 'frame', name: 'Frame' });
        useSelectionStore.getState().select(nodeSceneTarget('frame'));
      },
    },
  );
  fireEvent.contextMenu(screen.getByText('canvas surface'));
  expect(await screen.findByRole('menuitem', { name: 'Export…' })).toBeTruthy();
  expect(
    screen.queryByRole('menuitem', { name: 'Open in browser' }),
  ).toBeNull();
  expect(screen.queryByRole('menuitem', { name: 'Focus' })).toBeNull();
});
