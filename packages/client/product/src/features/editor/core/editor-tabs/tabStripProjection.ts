import {
  editorTabWorkspaceKey,
  isWorkspacePage,
  showsOnWorkspaceStrip,
  type EditorTab,
} from './editorTabs';

/**
 * The strip is two lists: PAGES on the left — every page of the open document,
 * in the document's own order — and SPACES on the right: browsers, splits and
 * pages of other workspaces opened while this workspace was open, in the order
 * they were opened. Another workspace's spaces wait on its own strip; the
 * active tab is always listed. Shortcut order follows what the reader sees.
 * `sections` groups the pages by document origin.
 */
export function projectTabStrip(
  tabs: readonly EditorTab[],
  workspaceKey?: string,
  pageOrder: readonly string[] = [],
  activeTabId: string | null = null,
) {
  const position = new Map(pageOrder.map((id, index) => [id, index]));
  const pages = tabs
    .filter((tab) => isWorkspacePage(tab, workspaceKey))
    .sort(
      (a, b) =>
        (position.get((a.resource as { pageId: string }).pageId) ?? 0) -
        (position.get((b.resource as { pageId: string }).pageId) ?? 0),
    );
  const sections: { key: string; tabs: EditorTab[] }[] = [];
  for (const tab of pages) {
    const key = editorTabWorkspaceKey(tab.resource) ?? tab.id;
    const existing = sections.find((section) => section.key === key);
    if (existing) existing.tabs.push(tab);
    else sections.push({ key, tabs: [tab] });
  }
  const spaces = tabs.filter(
    (tab) =>
      !isWorkspacePage(tab, workspaceKey) &&
      (tab.id === activeTabId || showsOnWorkspaceStrip(tab, workspaceKey)),
  );
  const orderedTabs = [...pages, ...spaces];
  const shortcutNumbers = new Map(
    orderedTabs.slice(0, 9).map((tab, index) => [tab.id, index + 1]),
  );
  return { pages, sections, spaces, orderedTabs, shortcutNumbers };
}

/** Whether two tabs live in the same list of the strip (pages or spaces). */
export function sameStripList(
  a: EditorTab,
  b: EditorTab,
  workspaceKey: string,
) {
  return isWorkspacePage(a, workspaceKey) === isWorkspacePage(b, workspaceKey);
}
