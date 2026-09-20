import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { visiblePages } from '@/features/workspace-surface/visiblePages';

/** Resolve the visible editable page used to validate delegated canvas ownership. */
export function resolveCanvasPage(doc: WorkspaceDoc): WorkspacePage {
  const activePageId = useActivePageStore.getState().activePageId;
  const selected = activePageId ? doc.getPage(activePageId) : undefined;
  const page = selected ?? visiblePages(doc)[0];
  if (page === undefined) throw new Error('No editable page is available');
  return page;
}
