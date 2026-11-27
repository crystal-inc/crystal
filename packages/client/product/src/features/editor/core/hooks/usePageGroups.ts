/** Reactive page-strip reads and labeled page-group actions. */

import { useCallback, useSyncExternalStore } from 'react';
import {
  nextUnusedGroupColor,
  type PageGroupColor,
  type PageStripAnchor,
  type PageStripEntry,
} from '@repo/workspace';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '../workspace/workspaceActions';

export function usePageStrip(): { entries: readonly PageStripEntry[] } {
  const doc = useWorkspaceDoc();
  const entries = useSyncExternalStore(
    useCallback((callback) => doc.subscribePages(callback), [doc]),
    useCallback(() => doc.getUserPageStripEntries(), [doc]),
  );
  return { entries };
}

export function usePageGroupActions() {
  const doc = useWorkspaceDoc();

  const createGroup = useCallback(
    (name: string, pageIds: readonly string[]): Promise<string> =>
      runWorkspaceAction(doc, 'Group pages', () =>
        doc.addPageGroup(
          name,
          nextUnusedGroupColor(doc.getPageGroups()),
          pageIds,
        ),
      ),
    [doc],
  );

  const renameGroup = useCallback(
    (id: string, name: string) => {
      runWorkspaceAction(doc, 'Rename group', () =>
        doc.renamePageGroup(id, name),
      ).catch((error) => console.error('Rename group failed:', error));
    },
    [doc],
  );

  const setGroupColor = useCallback(
    (id: string, color: PageGroupColor) => {
      runWorkspaceAction(doc, 'Change group color', () =>
        doc.setPageGroupColor(id, color),
      ).catch((error) => console.error('Change group color failed:', error));
    },
    [doc],
  );

  const ungroup = useCallback(
    (id: string) => {
      runWorkspaceAction(doc, 'Ungroup pages', () =>
        doc.ungroupPageGroup(id),
      ).catch((error) => console.error('Ungroup pages failed:', error));
    },
    [doc],
  );

  const movePages = useCallback(
    (
      pageIds: readonly string[],
      groupId: string | null,
      anchor: PageStripAnchor,
    ) => {
      runWorkspaceAction(doc, 'Move pages', () =>
        doc.movePagesToGroup(pageIds, groupId, anchor),
      ).catch((error) => console.error('Move pages failed:', error));
    },
    [doc],
  );

  const moveGroup = useCallback(
    (groupId: string, anchor: PageStripAnchor) => {
      runWorkspaceAction(doc, 'Move group', () =>
        doc.movePageGroup(groupId, anchor),
      ).catch((error) => console.error('Move group failed:', error));
    },
    [doc],
  );

  return {
    createGroup,
    renameGroup,
    setGroupColor,
    ungroup,
    movePages,
    moveGroup,
  };
}
