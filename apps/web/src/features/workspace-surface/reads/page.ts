import type { PageMeta } from '@repo/workspace/surface';
import type { WorkspaceDoc } from '@repo/workspace';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';

export function createPageReads(doc: WorkspaceDoc) {
  return {
    async getActivePage(): Promise<string> {
      const activePageId = useActivePageStore.getState().activePageId;
      if (activePageId) return activePageId;
      return doc.getPages()[0]?.id ?? '';
    },

    async getPages(): Promise<PageMeta[]> {
      return doc.getPages().map((p) => ({ id: p.id, name: p.name }));
    },
  };
}
