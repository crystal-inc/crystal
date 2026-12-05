/**
 * Page CRUD and reactive page list hooks against the active `WorkspaceDoc`.
 *
 * Each `add/remove/rename` call goes through `runWorkspaceAction(...)` (the
 * single labeled workspace-action boundary) so it lands in the undo stack as a
 * single named entry.
 *
 * Listing pages piggybacks on the scene store's `structuralVersion` — any
 * page add/remove mutates the Y.Doc which in turn wakes scene-level
 * observers. That's coarser than strictly necessary (unrelated node-add
 * also bumps it) but triggering a re-render of the page list on an
 * unrelated node change is cheap and strictly safe.
 */

import { useCallback, useSyncExternalStore } from 'react';
import type { WorkspacePage } from '@repo/workspace';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '../workspace/workspaceActions';
import { nextPageName } from '../operations/pages/nextPageName';
import { neighborPageId } from '../operations/pages/neighborPageId';
import { useCanvasPageStore, useCanvasPorts } from './useCanvasState';
import { useNavigateCodePage } from '../code-mode/useCodeModeDockActions';
import { useEditorNavigationIntent } from './useEditorNavigationIntent';
import { useOptionalEditorTabsOwner } from './useEditorTabs';
import { isWorkspacePage } from '../editor-tabs/editorTabs';
import { tabAfterLeaving } from '../editor-tabs/tabActivationHistory';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';

interface PageInfo {
  id: string;
  name: string;
  emptyCanvasIntroPending: boolean;
}

function pageInfo(p: WorkspacePage): PageInfo {
  return {
    id: p.id,
    name: p.name,
    emptyCanvasIntroPending: p.emptyCanvasIntroPending,
  };
}

/** Actions only — stable refs, no re-renders on page changes. */
export function usePageActions() {
  const ports = useCanvasPorts();
  const captureNavigation = useEditorNavigationIntent();
  const tabs = useOptionalEditorTabsOwner()?.controller;
  const doc = useWorkspaceDoc();
  const setActivePageId = useCanvasPageStore((s) => s.setActivePageId);

  const navigateCodePage = useNavigateCodePage();
  const setActivePage = useCallback(
    (id: string) => {
      if (!navigateCodePage(id)) setActivePageId(id);
    },
    [navigateCodePage, setActivePageId],
  );

  const addPage = useCallback(
    async (name?: string): Promise<string> => {
      const stillCurrent = captureNavigation();
      const id = await runWorkspaceAction(doc, 'Add page', () =>
        doc.addPage(name ?? nextPageName(doc.getUserPages())),
      );
      if (stillCurrent()) setActivePage(id);
      return id;
    },
    [doc, setActivePage, captureNavigation],
  );

  /**
   * Deleting the active page returns to the last visited surviving page.
   * Use the existing page fallback when the strip has no matching history.
   */
  const removePages = useCallback(
    (ids: readonly string[], preferredNextId?: string | null) => {
      const removing = new Set(ids);
      const activeId = ports.page.getState().activePageId;
      runWorkspaceAction(doc, 'Delete pages', () => {
        const snapshot = tabs?.getSnapshot();
        const workspace =
          snapshot?.contextWorkspaceKey ?? snapshot?.contextWorkspaceId;
        const remaining =
          snapshot?.tabs.flatMap((tab) =>
            tab.resource.kind === 'canvas' &&
            isWorkspacePage(tab, workspace ?? undefined) &&
            doc.getPage(tab.resource.pageId) &&
            !removing.has(tab.resource.pageId)
              ? [{ id: tab.id, pageId: tab.resource.pageId }]
              : [],
          ) ?? [];
        const recent = tabAfterLeaving(
          snapshot?.tabActivationHistory,
          remaining.map(({ id }) => id),
          undefined,
        );
        const nextId =
          remaining.find(({ id }) => id === recent)?.pageId ??
          (preferredNextId && !removing.has(preferredNextId)
            ? preferredNextId
            : activeId === null
              ? null
              : neighborPageId(
                  doc.getUserPages().map((page) => page.id),
                  activeId,
                  removing,
                ));
        doc.removePages(ids);
        if (activeId !== null && removing.has(activeId))
          setActivePageId(nextId);
      }).catch((e) => console.error('Delete pages failed:', e));
    },
    [doc, setActivePageId, ports, tabs],
  );

  const removePage = useCallback(
    (id: string) => removePages([id]),
    [removePages],
  );

  const renamePage = useCallback(
    (id: string, name: string) => {
      runWorkspaceAction(doc, 'Rename page', () =>
        doc.renamePage(id, name),
      ).catch((e) => console.error('Rename page failed:', e));
    },
    [doc],
  );

  const reorderPages = useCallback(
    (newOrder: readonly string[]) => {
      runWorkspaceAction(doc, 'Reorder pages', () =>
        doc.reorderPages(newOrder),
      ).catch((e) => console.error('Reorder pages failed:', e));
    },
    [doc],
  );

  const duplicatePage = useCallback(
    async (id: string): Promise<string> => {
      const stillCurrent = captureNavigation();
      // A large page is copied in slices, giving the thread back between them.
      const newId = await runWorkspaceAction(doc, 'Duplicate page', () =>
        doc.duplicatePageInSlices(id, MAIN_THREAD_WRITE_SLICES),
      );
      if (stillCurrent()) setActivePage(newId);
      return newId;
    },
    [doc, setActivePage, captureNavigation],
  );

  const getPages = useCallback(
    (): PageInfo[] => doc.getUserPages().map(pageInfo),
    [doc],
  );

  const getActivePageId = useCallback(
    (): string => ports.page.getState().activePageId ?? '',
    [ports],
  );

  return {
    addPage,
    removePage,
    removePages,
    renamePage,
    reorderPages,
    duplicatePage,
    setActivePage,
    getPages,
    getActivePageId,
  };
}

/** Pages list + active page id. Re-renders on page add/remove/rename.
 *  Store-level validity is enforced by `attachActivePageGuard` (wired in
 *  bootstrap) — the hook trusts the store and just reads it. */
export function usePages() {
  const doc = useWorkspaceDoc();
  const activePageId = useCanvasPageStore((s) => s.activePageId);

  // `getPages()` returns a cached array that's invalidated on every page
  // mutation by the doc. useSyncExternalStore's === comparison keeps
  // things stable between unrelated renders.
  const pages = useSyncExternalStore(
    useCallback((cb) => doc.subscribePages(cb), [doc]),
    useCallback(() => doc.getUserPages(), [doc]),
  );

  // Map shadow shape to the plain PageInfo the UI expects. Re-wraps on
  // every render, but the shape is tiny and consumers memoize downstream.
  return { pages: pages.map(pageInfo), activePageId };
}
