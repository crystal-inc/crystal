import { afterEach, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { CommentLayer } from '@/features/comments/ui/CommentLayer';
import { DEVICE_COMMENT_AUTHOR } from '@/features/comments/core/commentAuthor';
import * as anchors from '@/features/comments/core/anchors';

// The surface places every pin through this once per render.
vi.mock('@/features/comments/core/anchors', async (actual) => {
  const module =
    await actual<typeof import('@/features/comments/core/anchors')>();
  return { ...module, anchorWorldPoint: vi.fn(module.anchorWorldPoint) };
});
const placements = vi.mocked(anchors.anchorWorldPoint);

let teardown: (() => Promise<void>) | null = null;
afterEach(async () => {
  act(() => useToolStore.getState().setTool('move'));
  await teardown?.();
  teardown = null;
});

it('re-places pins for a change to their anchors, not for every scene write', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: `comment-anchors-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const owned = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'comments-view',
      paneId: 'main',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const state = owned.session.binding.state;
  state.page.getState().setActivePageId(page.id);
  state.viewportSize.getState().setOrigin(0, 0);
  state.viewportSize.getState().setSize(800, 600);
  state.viewport.getState().setViewport({ x: 0, y: 0, scale: 1 });
  const graph = page.sceneGraph;
  // The canvas engine publishes every graph batch as the view's scene version.
  // The port is the session's own store; the test stands in for its writer.
  const sceneStore = state.scene as unknown as {
    setState(partial: { version: number }): void;
  };
  const stopVersion = graph.subscribeAll(() =>
    sceneStore.setState({ version: graph.getVersion() }),
  );
  graph.addNode({
    ...createTestNode('frame', { transform: { x: 100, y: 100 } }),
    id: 'parent',
  });
  graph.addNode(
    {
      ...createTestNode('rect', { transform: { x: 10, y: 10 } }),
      id: 'anchored',
    },
    'parent',
  );
  graph.addNode({ ...createTestNode('rect'), id: 'elsewhere' });
  doc.comments.createThread({
    anchor: {
      kind: 'node',
      pageId: page.id,
      nodeId: 'anchored',
      offsetX: 5,
      offsetY: 5,
      fallbackX: 0,
      fallbackY: 0,
    },
    body: 'Hello',
    author: DEVICE_COMMENT_AUTHOR,
  });
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <WorkspaceDocProvider value={doc}>
        <CanvasSessionProvider value={owned.session}>
          {children}
        </CanvasSessionProvider>
      </WorkspaceDocProvider>
    </QueryClientProvider>
  );
  const view = render(<CommentLayer />, { wrapper });
  teardown = async () => {
    stopVersion();
    view.unmount();
    owned.close();
    await doc.destroy();
  };
  act(() => useToolStore.getState().setTool('comment'));
  const pin = () =>
    view.container.querySelector<HTMLElement>('[data-comment-pin]')!;
  expect(pin().style.left).toBe('115px');

  placements.mockClear();
  act(() => graph.updateComponent('elsewhere', 'transform', { x: 300 }));
  act(() => graph.updateNode('elsewhere', { name: 'Renamed' }));
  expect(placements).not.toHaveBeenCalled();

  act(() => graph.updateComponent('parent', 'transform', { x: 200 }));
  expect(pin().style.left).toBe('215px');
  act(() => graph.updateComponent('anchored', 'transform', { x: 20 }));
  expect(pin().style.left).toBe('225px');
});
