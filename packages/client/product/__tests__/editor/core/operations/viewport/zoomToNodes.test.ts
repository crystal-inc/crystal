import { createStore } from 'zustand';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { zoomToNodes } from '@/features/editor/core/operations/viewport/zoomToNodes';
import { showPage } from '@/features/editor/core/operations/pages/showPage';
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
  it('stays on the page it reveals when another was chosen just before', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `zoom-choice-${crypto.randomUUID()}`,
    });
    vi.stubGlobal(
      'document',
      Object.assign(new EventTarget(), { hidden: true }),
    );
    vi.useFakeTimers();
    try {
      const first = doc.getPages()[0]!;
      const second = doc.addPage('Second');
      first.sceneGraph.addNode(
        { ...createNode('frame', {}), id: 'first-frame' },
        null,
      );
      const active = () => useActivePageStore.getState().activePageId;
      useActivePageStore.getState().setActivePageId(first.id);
      showPage(mainCanvasViewState, second, { exists: () => true });
      expect(zoomToNodes(doc, ['first-frame'], mainCanvasViewState)).toBe(true);
      expect(active()).toBe(first.id);
      vi.runAllTimers();
      expect(active()).toBe(first.id);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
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

describe('zoomToNodes page lookup', () => {
  it('reveals a surviving frame when another requested frame was deleted from an earlier Compact page', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `zoom-deleted-${crypto.randomUUID()}`,
      backend: 'compact',
    });
    try {
      const first = doc.getPages()[0]!;
      const second = doc.getPage(doc.addPage('Second'))!;
      const removed = createNode('frame');
      const surviving = createNode('frame');
      first.sceneGraph.addNode(removed);
      second.sceneGraph.addNode(surviving);
      first.sceneGraph.removeNode(removed.id);
      useActivePageStore.getState().setActivePageId(first.id);

      expect(
        zoomToNodes(doc, [removed.id, surviving.id], mainCanvasViewState),
      ).toBe(true);
      expect(useActivePageStore.getState().activePageId).toBe(second.id);
    } finally {
      await doc.destroy();
    }
  });

  it('reads only the owning page among many', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `zoom-many-${crypto.randomUUID()}`,
    });
    try {
      let last = doc.getPages()[0]!.id;
      for (let i = 1; i < 100; i++) last = doc.addPage(`P${i}`);
      doc.getPage(last)!.sceneGraph.addNode(
        {
          ...createNode('frame', { transform: { width: 20, height: 10 } }),
          id: 'far',
        },
        null,
      );
      const reads = doc
        .getPages()
        .filter((page) => page.id !== last)
        .map((page) => vi.spyOn(page.sceneGraph, 'getNode'));
      expect(zoomToNodes(doc, ['far'], mainCanvasViewState)).toBe(true);
      expect(useActivePageStore.getState().activePageId).toBe(last);
      expect(reads.every((read) => read.mock.calls.length === 0)).toBe(true);
    } finally {
      await doc.destroy();
    }
  });
});
