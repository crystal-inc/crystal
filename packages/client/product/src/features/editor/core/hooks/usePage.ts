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
import { useEditorNavigationIntent } from './useEditorNavigationIntent';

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
  const doc = useWorkspaceDoc();
  const setActivePageId = useCanvasPageStore((s) => s.setActivePageId);

  /**
   * A new page lands right AFTER the active one (in its group), named the next
   * "Page N" — where the reader is working, not at the far end of the strip.
   */
  const addPage = useCallback(
    async (name?: string): Promise<string> => {
      const stillCurrent = captureNavigation();
      const activeId = ports.page.getState().activePageId;
      const id = await runWorkspaceAction(doc, 'Add page', () => {
        const added = doc.addPage(name ?? nextPageName(doc.getPages()));
        const active = activeId ? doc.getPage(activeId) : undefined;
        if (active) {
          const groupId =
            active.groupId !== null &&
            doc.getPageGroups().some((group) => group.id === active.groupId)
              ? active.groupId
              : null;
          doc.movePagesToGroup([added], groupId, { after: active.id });
        }
        return added;
      });
      if (stillCurrent()) setActivePageId(id);
      return id;
    },
    [doc, setActivePageId, ports, captureNavigation],
  );

  /**
   * Deleting the active page hands over to its neighbour — `preferredNextId`
   * when the caller knows better (the next OPEN tab), else the next surviving
   * page in document order — never back to the first page of the document.
   */
  const removePages = useCallback(
    (ids: readonly string[], preferredNextId?: string | null) => {
      const removing = new Set(ids);
      const activeId = ports.page.getState().activePageId;
      runWorkspaceAction(doc, 'Delete pages', () => {
        const nextId =
          preferredNextId && !removing.has(preferredNextId)
            ? preferredNextId
            : activeId === null
              ? null
              : neighborPageId(
                  doc.getPages().map((page) => page.id),
                  activeId,
                  removing,
                );
        doc.removePages(ids);
        if (activeId !== null && removing.has(activeId))
          setActivePageId(nextId);
      }).catch((e) => console.error('Delete pages failed:', e));
    },
    [doc, setActivePageId, ports],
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
      const newId = await runWorkspaceAction(doc, 'Duplicate page', () =>
        doc.duplicatePage(id),
      );
      if (stillCurrent()) setActivePageId(newId);
      return newId;
    },
    [doc, setActivePageId, captureNavigation],
  );

  const setActivePage = useCallback(
    (id: string) => setActivePageId(id),
    [setActivePageId],
  );

  const getPages = useCallback(
    (): PageInfo[] => doc.getPages().map(pageInfo),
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
    useCallback(() => doc.getPages(), [doc]),
  );

  // Map shadow shape to the plain PageInfo the UI expects. Re-wraps on
  // every render, but the shape is tiny and consumers memoize downstream.
  return { pages: pages.map(pageInfo), activePageId };
}
