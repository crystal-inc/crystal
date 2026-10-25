import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';

const render = vi.fn(async (_input: { pageId?: string }) => ({
  bytes: new Uint8Array([1, 2, 3]),
  mimeType: 'image/jpeg',
}));
vi.mock(
  '@/features/workspace-preview/generation/WebWorkspacePreviewRenderer',
  () => ({
    createBrowserPageThumbnailRenderer: () => ({
      render,
      destroy: async () => {},
    }),
  }),
);

const { createPageThumbnails } = await import(
  '@/features/editor/core/page-thumbnails/pageThumbnails'
);

afterEach(() => {
  vi.useRealTimers();
  render.mockClear();
});

describe('page thumbnails', () => {
  it('bakes a page once it settles and keeps the picture ready', async () => {
    vi.useFakeTimers();
    globalThis.URL.createObjectURL ??= () => 'blob:x';
    globalThis.URL.revokeObjectURL ??= () => {};
    const doc = await WorkspaceTesting.open({ workspaceId: 'thumbs' });
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
      }),
    );
    const thumbnails = createPageThumbnails(doc, () => 'light');
    await vi.runAllTimersAsync();
    expect(render).toHaveBeenCalledOnce();
    expect(render.mock.calls[0]![0]).toMatchObject({ pageId: page.id });
    expect(thumbnails.getSnapshot().get(page.id)?.aspect).toBe(2);
    thumbnails.dispose();
    doc.destroy();
  });
});
