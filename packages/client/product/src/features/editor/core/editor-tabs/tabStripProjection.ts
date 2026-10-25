import type { EditorTab } from './editorTabs';

/** Whether a tab is a page of the open document, listed on the left. */
function isOwnPage(tab: EditorTab, workspaceId: string) {
  return (
    tab.resource.kind === 'canvas' && tab.resource.workspaceId === workspaceId
  );
}

/**
 * The strip is two lists: PAGES on the left — every page of the open document,
 * in the document's own order — and SPACES on the right: browsers, splits and
 * pages of other workspaces, in the order they were opened. Shortcut order
 * follows what the reader sees.
 */
export function projectTabStrip(
  tabs: readonly EditorTab[],
  workspaceId: string,
  pageOrder: readonly string[],
) {
  const position = new Map(pageOrder.map((id, index) => [id, index]));
  const pages = tabs
    .filter((tab) => isOwnPage(tab, workspaceId))
    .sort(
      (a, b) =>
        (position.get((a.resource as { pageId: string }).pageId) ?? 0) -
        (position.get((b.resource as { pageId: string }).pageId) ?? 0),
    );
  const spaces = tabs.filter((tab) => !isOwnPage(tab, workspaceId));
  const orderedTabs = [...pages, ...spaces];
  const shortcutNumbers = new Map(
    orderedTabs.slice(0, 9).map((tab, index) => [tab.id, index + 1]),
  );
  return { pages, spaces, orderedTabs, shortcutNumbers };
}

/** Whether two tabs live in the same list of the strip (pages or spaces). */
export function sameStripList(a: EditorTab, b: EditorTab, workspaceId: string) {
  return isOwnPage(a, workspaceId) === isOwnPage(b, workspaceId);
}
