import { editorTabWorkspaceKey, type EditorTab } from './editorTabs';

/**
 * Whether a tab is a page of the open document, listed on the left. Without
 * a document key every page tab counts. A page is the open document's only
 * when its origin matches too: the same workspace id in another library is
 * another file.
 */
function isOwnPage(tab: EditorTab, workspaceKey: string | undefined) {
  return (
    tab.resource.kind === 'canvas' &&
    (workspaceKey === undefined ||
      editorTabWorkspaceKey(tab.resource) === workspaceKey)
  );
}

/**
 * The strip is two lists: PAGES on the left — every page of the open document,
 * in the document's own order — and SPACES on the right: browsers, splits and
 * pages of other workspaces, in the order they were opened. Shortcut order
 * follows what the reader sees. `sections` groups the pages by document
 * origin.
 */
export function projectTabStrip(
  tabs: readonly EditorTab[],
  workspaceKey?: string,
  pageOrder: readonly string[] = [],
) {
  const position = new Map(pageOrder.map((id, index) => [id, index]));
  const pages = tabs
    .filter((tab) => isOwnPage(tab, workspaceKey))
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
  const spaces = tabs.filter((tab) => !isOwnPage(tab, workspaceKey));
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
  return isOwnPage(a, workspaceKey) === isOwnPage(b, workspaceKey);
}
