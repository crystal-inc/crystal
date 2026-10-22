import { editorTabWorkspaceKey, type EditorTab } from './editorTabs';

interface TabStripSection {
  readonly key: string;
  readonly name?: string;
  readonly tabs: EditorTab[];
}

/** Workspace grouping and shortcut order are one projection of open resources. */
export function projectTabStrip(tabs: readonly EditorTab[]) {
  const workspaces = new Set(
    tabs.flatMap((tab) =>
      tab.resource.kind === 'canvas'
        ? [editorTabWorkspaceKey(tab.resource)]
        : [],
    ),
  );
  const grouped = workspaces.size > 1;
  const sections: TabStripSection[] = [];
  for (const tab of tabs) {
    const workspaceId =
      tab.resource.kind === 'canvas'
        ? editorTabWorkspaceKey(tab.resource)
        : null;
    const key = grouped && workspaceId ? workspaceId : tab.id;
    const existing = sections.find((section) => section.key === key);
    if (existing) existing.tabs.push(tab);
    else
      sections.push({
        key,
        ...(grouped && workspaceId
          ? { name: tab.workspaceName || 'Untitled' }
          : {}),
        tabs: [tab],
      });
  }
  const orderedTabs = sections.flatMap((section) => section.tabs);
  const shortcutNumbers = new Map(
    orderedTabs.slice(0, 9).map((tab, index) => [tab.id, index + 1]),
  );
  return { sections, orderedTabs, shortcutNumbers };
}
