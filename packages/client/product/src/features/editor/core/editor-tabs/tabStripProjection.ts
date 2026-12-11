import {
  editorTabWorkspaceKey,
  isWorkspacePage,
  type EditorTab,
} from './editorTabs';

/**
 * The strip lists every page of the open document, in the document's own
 * order. Shortcut order follows what the reader sees. `sections` groups the
 * pages by document origin.
 */
export function projectTabStrip(
  tabs: readonly EditorTab[],
  workspaceKey?: string,
  pageOrder: readonly string[] = [],
) {
  const position = new Map(pageOrder.map((id, index) => [id, index]));
  const pages = tabs
    .filter((tab) => isWorkspacePage(tab, workspaceKey))
    .sort(
      (a, b) =>
        (position.get(a.resource.pageId) ?? 0) -
        (position.get(b.resource.pageId) ?? 0),
    );
  const sections: { key: string; tabs: EditorTab[] }[] = [];
  for (const tab of pages) {
    const key = editorTabWorkspaceKey(tab.resource);
    const existing = sections.find((section) => section.key === key);
    if (existing) existing.tabs.push(tab);
    else sections.push({ key, tabs: [tab] });
  }
  const shortcutNumbers = new Map(
    pages.slice(0, 9).map((tab, index) => [tab.id, index + 1]),
  );
  return { pages, sections, shortcutNumbers };
}
