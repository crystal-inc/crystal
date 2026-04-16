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
    const { workspace } = useWorkspaceStore.getState();
    if (!workspace) return [];
    return workspace.getPages().map((p) => ({ id: p.id, name: p.name }));
  };

  const getActivePageId = (): string => {
    const { workspace } = useWorkspaceStore.getState();
    return workspace?.getActivePageId() ?? '';
  };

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
  // wsVersion is a primitive counter — Zustand detects changes via ===.
  // Every workspace mutation bumps it, which triggers re-render.
  // We then read fresh data from the mutable workspace object.
  const wsVersion = useWorkspaceStore((s) => s.wsVersion);
  const workspace = useWorkspaceStore.getState().workspace;

  void wsVersion;

  const pageList: PageInfo[] = workspace
    ? workspace.getPages().map((p) => ({ id: p.id, name: p.name }))
    : [];

  const activePageId = workspace?.getActivePageId() ?? null;

  return { pages: pageList, activePageId };
}
