import { createStore } from 'zustand';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { zoomToNodes } from '@/features/editor/core/operations/viewport/zoomToNodes';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { focusBounds } from '@/features/editor/core/operations/interactive/focusBounds';

vi.mock('@/features/editor/core/operations/interactive/focusBounds', () => ({
  focusBounds: vi.fn(),
}));
afterEach(() => {
  useActivePageStore.getState().setActivePageId(null);
  vi.clearAllMocks();
});

describe('zoomToNodes', () => {
  it('opens the page of a frame and focuses its world bounds', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `zoom-${crypto.randomUUID()}`,
    });
    try {
      const first = doc.getPages()[0]!;
      const secondId = doc.addPage('Warianty');
      const second = doc.getPage(secondId)!;
      second.sceneGraph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 400, y: 300, width: 200, height: 100, rotation: 0 },
          }),
          id: 'variant-frame',
        },
        null,
      );
      useActivePageStore.getState().setActivePageId(first.id);
      expect(zoomToNodes(doc, ['variant-frame'], mainCanvasViewState)).toBe(
        true,
      );
      expect(useActivePageStore.getState().activePageId).toBe(secondId);
      expect(focusBounds).toHaveBeenCalledWith(
        { x: 400, y: 300, width: 200, height: 100 },
        mainCanvasViewState,
      );
      expect(zoomToNodes(doc, ['deleted-frame'], mainCanvasViewState)).toBe(
        false,
      );
      expect(useActivePageStore.getState().activePageId).toBe(secondId);
    } finally {
      await doc.destroy();
    }
  });
  it('reveals the page in its owning canvas without changing the main page', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `zoom-owner-${crypto.randomUUID()}`,
    });
    try {
      const first = doc.getPages()[0]!;
      const secondId = doc.addPage('Reference');
      doc.getPage(secondId)!.sceneGraph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 100, y: 200, width: 300, height: 400, rotation: 0 },
          }),
          id: 'reference-frame',
        },
        null,
      );
      useActivePageStore.getState().setActivePageId('main-page');
      const page = createStore<
        ReturnType<typeof useActivePageStore.getState>
      >()((set) => ({
        ...useActivePageStore.getInitialState(),
        activePageId: first.id,
        setActivePageId: (activePageId) => set({ activePageId }),
      }));
      const ports = { ...mainCanvasViewState, page };
      expect(zoomToNodes(doc, ['reference-frame'], ports)).toBe(true);
      expect(page.getState().activePageId).toBe(secondId);
      expect(useActivePageStore.getState().activePageId).toBe('main-page');
      expect(focusBounds).toHaveBeenCalledWith(
        { x: 100, y: 200, width: 300, height: 400 },
        ports,
      );
    } finally {
      await doc.destroy();
    }
  });
});
