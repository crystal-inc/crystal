import type { ReactNode } from 'react';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithDoc } from '../../../../../_test-utils';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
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
// The menu uses a live page session without mounting a renderer.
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
let releaseCanvas: (() => Promise<void>) | undefined;

afterEach(async () => {
  cleanup();
  await releaseCanvas?.();
  releaseCanvas = undefined;
});

describe('canvas auto-layout command', () => {
  it('shows Add for a shape, then Remove for its auto-layout frame', async () => {
    let canvas: CanvasSession | undefined;
    function CanvasFixture() {
      if (!canvas) throw new Error('Canvas setup must attach a page session');
      return (
        <CanvasSessionProvider value={canvas}>
          <EditorCanvas />
        </CanvasSessionProvider>
      );
    }
    const { doc, user } = await renderWithDoc(<CanvasFixture />, {
      setup: (workspace) => {
        const page = workspace.getPages()[0]!;
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 0, y: 0, width: 80, height: 40, rotation: 0 },
          }),
          id: 'shape',
        });
        const owned = createPageCanvasSession(
          workspace,
          page,
          {
            viewId: 'auto-layout-menu',
            paneId: 'main',
            resource: { kind: 'canvas', key: workspace.id },
          },
          () => true,
        );
        canvas = owned.session;
        const detach = owned.attach();
        releaseCanvas = async () => {
          detach();
          owned.close();
          await workspace.destroy();
        };
        canvas.binding.state.selection
          .getState()
          .select(nodeSceneTarget('shape'));
      },
    });
    const graph = doc.getPages()[0]!.sceneGraph;

    fireEvent.contextMenu(screen.getByText('canvas surface'));
    expect(
      screen.getByRole('menu').querySelector('[data-floating-container]'),
    ).not.toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Add auto layout' }));
    await waitFor(() =>
      expect(graph.getNode('shape')?.parentId).not.toBeNull(),
    );
    const frameId = graph.getNode('shape')!.parentId!;
    expect(
      graph.getNode(frameId)?.components.children?.flexLayout,
    ).toBeTruthy();

    fireEvent.contextMenu(screen.getByText('canvas surface'));
    expect(
      screen.queryByRole('menuitem', { name: 'Add auto layout' }),
    ).toBeNull();
    await user.click(
      screen.getByRole('menuitem', { name: 'Remove auto layout' }),
    );
    await waitFor(() =>
      expect(
        graph.getNode(frameId)?.components.children?.flexLayout,
      ).toBeUndefined(),
    );
  });
});
