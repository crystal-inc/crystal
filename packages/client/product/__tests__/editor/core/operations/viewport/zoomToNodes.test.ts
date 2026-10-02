import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { zoomToNodes } from '@/features/editor/core/operations/viewport/zoomToNodes';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { focusBounds } from '@/features/editor/core/operations/interactive/focusBounds';

vi.mock('@/features/editor/core/operations/interactive/focusBounds', () => ({ focusBounds: vi.fn() }));
afterEach(() => { useActivePageStore.getState().setActivePageId(null); vi.clearAllMocks(); });

describe('zoomToNodes', () => {
  it('opens the page of a frame and focuses its world bounds', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `zoom-${crypto.randomUUID()}` });
    try {
      const first = doc.getPages()[0]!;
      const secondId = doc.addPage('Warianty');
      const second = doc.getPage(secondId)!;
      second.sceneGraph.addNode({ ...createNode('frame', { transform: { x: 400, y: 300, width: 200, height: 100, rotation: 0 } }), id: 'variant-frame' }, null);
      useActivePageStore.getState().setActivePageId(first.id);
      expect(zoomToNodes(doc, ['variant-frame'])).toBe(true);
      expect(useActivePageStore.getState().activePageId).toBe(secondId);
      expect(focusBounds).toHaveBeenCalledWith({ x: 400, y: 300, width: 200, height: 100 });
      expect(zoomToNodes(doc, ['deleted-frame'])).toBe(false);
      expect(useActivePageStore.getState().activePageId).toBe(secondId);
    } finally {
      await doc.destroy();
    }
  });
});
