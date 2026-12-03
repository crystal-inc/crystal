import type { ReactNode } from 'react';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithDoc } from '../../../../../_test-utils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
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
vi.mock('@/features/comments/ui/CommentLayer', () => ({
  CommentLayer: () => null,
}));
afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('canvas auto-layout command', () => {
  it('shows Add for a shape, then Remove for its auto-layout frame', async () => {
    const { doc, user } = await renderWithDoc(<EditorCanvas />, {
      setup: (workspace) => {
        const graph = workspace.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({
          ...createNode('rect', {
            transform: { x: 0, y: 0, width: 80, height: 40, rotation: 0 },
          }),
          id: 'shape',
        });
        useSelectionStore.getState().select(nodeSceneTarget('shape'));
      },
    });
    const graph = doc.getPages()[0]!.sceneGraph;

    fireEvent.contextMenu(screen.getByText('canvas surface'));
    expect(screen.getByRole('menu').hasAttribute('data-floating-container')).toBe(true);
    await user.click(screen.getByRole('menuitem', { name: 'Add auto layout' }));
    await waitFor(() => expect(graph.getNode('shape')?.parentId).not.toBeNull());
    const frameId = graph.getNode('shape')!.parentId!;
    expect(graph.getNode(frameId)?.components.children?.flexLayout).toBeTruthy();

    fireEvent.contextMenu(screen.getByText('canvas surface'));
    expect(screen.queryByRole('menuitem', { name: 'Add auto layout' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Remove auto layout' }));
    await waitFor(() =>
      expect(graph.getNode(frameId)?.components.children?.flexLayout).toBeUndefined(),
    );
  });
});
