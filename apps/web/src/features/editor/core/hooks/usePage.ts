import { useWorkspaceStore } from '../stores/workspace';

interface PageInfo {
  id: string;
  name: string;
}

/**
 * Returns page actions only — stable function refs, no re-renders on page changes.
 * Reads from workspace store which manages persisted pages.
 */
export function usePageActions() {
  const addPage = useWorkspaceStore((s) => s.addPage);
  const removePage = useWorkspaceStore((s) => s.removePage);
  const renamePage = useWorkspaceStore((s) => s.renamePage);
  const reorderPages = useWorkspaceStore((s) => s.reorderPages);
  const duplicatePage = useWorkspaceStore((s) => s.duplicatePage);
  const setActivePage = useWorkspaceStore((s) => s.switchPage);

  const getPages = (): PageInfo[] => {
    const { workspace, pages } = useWorkspaceStore.getState();
    if (!workspace) return [];
    return workspace.pageIds
      .map((id) => {
        const page = pages.get(id);
        return page ? { id: page.id, name: page.name } : null;
      })
      .filter((p): p is PageInfo => p !== null);
  };

  const getActivePageId = (): string =>
    useWorkspaceStore.getState().activePageId ?? '';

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

/** Returns pages list + active page ID. Re-renders when workspace pages change. */
export function usePages() {
  const workspace = useWorkspaceStore((s) => s.workspace);
  const pages = useWorkspaceStore((s) => s.pages);
  const activePageId = useWorkspaceStore((s) => s.activePageId);

  const pageList: PageInfo[] = workspace
    ? workspace.pageIds
        .map((id) => {
          const page = pages.get(id);
          return page ? { id: page.id, name: page.name } : null;
        })
        .filter((p): p is PageInfo => p !== null)
    : [];

  return { pages: pageList, activePageId };
}
