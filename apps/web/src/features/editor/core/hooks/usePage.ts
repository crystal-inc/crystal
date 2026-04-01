import { usePageStore } from '../stores/page';
import { useSceneStore } from '../stores/scene';

/**
 * Returns page actions only — stable function refs, no re-renders on page changes.
 * Includes `getPages()` / `getActivePageId()` getters for use in callbacks
 * where you need fresh data (avoids stale closure issues).
 * Follows the same pattern as `useSceneActions()`.
 */
export function usePageActions() {
  const addPage = usePageStore((s) => s.addPage);
  const removePage = usePageStore((s) => s.removePage);
  const renamePage = usePageStore((s) => s.renamePage);
  const reorderPages = usePageStore((s) => s.reorderPages);
  const duplicatePage = usePageStore((s) => s.duplicatePage);
  const setActivePage = usePageStore((s) => s.setActivePage);
  const getPages = usePageStore((s) => s.getPages);
  const getActivePageId = usePageStore((s) => s.getActivePageId);

  return {
    addPage,
    removePage,
    renamePage,
    reorderPages,
    duplicatePage,
    setActivePage,
    getPages,
    getActivePageId,
  };
}

/** Returns pages list + active page ID. Re-renders on structural changes. */
export function usePages() {
  const structuralVersion = useSceneStore((s) => s.structuralVersion);
  const version = useSceneStore((s) => s.version);
  const pages = usePageStore((s) => s.getPages());
  const activePageId = usePageStore((s) => s.getActivePageId());

  return { pages, activePageId, structuralVersion, version };
}
