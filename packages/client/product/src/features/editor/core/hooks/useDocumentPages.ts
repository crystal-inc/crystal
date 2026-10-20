import { useEditorTabsOwner } from './useEditorTabs';
import { useState } from 'react';
import { usePageActions, usePages } from './usePage';
import { usePageGroupActions, usePageStrip } from './usePageGroups';
import { useEditorTabActions } from './useEditorTabActions';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { usePageGroupCollapseStore } from '../stores/pageGroupCollapse';
export function useDocumentPages() {
  const doc = useWorkspaceDoc();
  const tabsOwner = useEditorTabsOwner();
  const { pages, activePageId } = usePages();
  const { entries } = usePageStrip();
  const pagesActions = usePageActions();
  const groups = usePageGroupActions();
  const tabs = useEditorTabActions();
  const [selected, setSelected] = useState<readonly string[]>([]);
  const collapsed = usePageGroupCollapseStore((state) => state.collapsed);
  const setCollapsed = usePageGroupCollapseStore((state) => state.setCollapsed);
  return {
    pages: pages.map((page) => ({ id: page.id, name: page.name })),
    entries,
    selected,
    activePageId,
    collapsed,
    groups,
    toggle: (id: string) =>
      setSelected((ids) =>
        ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id],
      ),
    open: (id: string, name: string) => tabs.openPage(doc.id, id, name),
    rename: pagesActions.renamePage,
    duplicate: pagesActions.duplicatePage,
    remove: (id: string) => {
      if (pages.length > 1) pagesActions.removePage(id);
    },
    add: pagesActions.addPage,
    groupSelected: () =>
      groups.createGroup(
        'Group',
        selected.filter((id) => pages.some((page) => page.id === id)),
      ),
    toggleGroup: (id: string) => setCollapsed(id, !collapsed[id]),
    closeGroup: (pageIds: readonly string[]) => {
      // Closing tabs is reader organization; the document group remains.
      const snapshot = tabsOwner.controller.getSnapshot();
      tabs.close(
        snapshot.tabs
          .filter(
            (tab) =>
              tab.resource.kind === 'canvas' &&
              tab.resource.workspaceId === doc.id &&
              pageIds.includes(tab.resource.pageId),
          )
          .map((tab) => tab.id),
      );
    },
  };
}
