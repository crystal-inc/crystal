import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { resolveDraftPage } from '@/features/live-draft/resolveDraftPage';

async function openDoc() {
  return WorkspaceTesting.open({
    workspaceId: `live-draft-page-${crypto.randomUUID()}`,
  });
}

afterEach(() => {
  useActivePageStore.getState().setActivePageId(null);
});

describe('resolveDraftPage', () => {
  it('returns the page the user is looking at', async () => {
    const doc = await openDoc();
    try {
      const second = doc.getPage(doc.addPage('Second'))!;
      useActivePageStore.getState().setActivePageId(second.id);

      expect(resolveDraftPage(doc).id).toBe(second.id);
    } finally {
      await doc.destroy();
    }
  });

  it('falls back to the first visible page when no page is active', async () => {
    const doc = await openDoc();
    try {
      // The store is client-local and starts `null`, so this is the state a freshly opened
      // document is in — not an edge case.
      expect(useActivePageStore.getState().activePageId).toBeNull();

      expect(resolveDraftPage(doc).id).toBe(doc.getPages()[0]!.id);
    } finally {
      await doc.destroy();
    }
  });

  it('falls back when the active id names a page the document no longer has', async () => {
    const doc = await openDoc();
    try {
      const removed = doc.getPage(doc.addPage('Doomed'))!;
      useActivePageStore.getState().setActivePageId(removed.id);
      doc.removePage(removed.id);

      expect(resolveDraftPage(doc).id).toBe(doc.getPages()[0]!.id);
    } finally {
      await doc.destroy();
    }
  });

  it('throws when the document has nowhere to write', async () => {
    const doc = await openDoc();
    try {
      for (const page of doc.getPages()) doc.removePage(page.id);

      expect(() => resolveDraftPage(doc)).toThrow(
        'No editable page is available',
      );
    } finally {
      await doc.destroy();
    }
  });
});
