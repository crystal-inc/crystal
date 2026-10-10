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
import { useCanvasPageStore, useCanvasPorts } from './useCanvasState';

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
  const doc = useWorkspaceDoc();
  const setActivePageId = useCanvasPageStore((s) => s.setActivePageId);

  const addPage = useCallback(
    async (name?: string): Promise<string> => {
      const id = await runWorkspaceAction(doc, 'Add page', () =>
        doc.addPage(name ?? 'Untitled'),
      );
      setActivePageId(id);
      return id;
    },
    [doc, setActivePageId],
  );

  const removePage = useCallback(
    (id: string) => {
      const activeId = ports.page.getState().activePageId;
      // Post-action logic runs inside the atomic fn so we stay fire-and-forget.
      runWorkspaceAction(doc, 'Remove page', () => {
        const nextId =
          doc.getPages().find((page) => page.id !== id)?.id ?? null;
        doc.removePage(id);
        // If we just deleted the active page, fall back to the first
        // remaining page. The structuralVersion bump from removal triggers
        // consumer re-renders; this keeps the scene shim pointed at a
        // live page.
        if (activeId === id) {
          setActivePageId(nextId);
        }
      }).catch((e) => console.error('Remove page failed:', e));
    },
    [doc, setActivePageId, ports],
  );

  const removePages = useCallback(
    (ids: readonly string[]) => {
      const removing = new Set(ids);
      const activeId = ports.page.getState().activePageId;
      runWorkspaceAction(doc, 'Delete pages', () => {
        const nextId =
          doc.getPages().find((page) => !removing.has(page.id))?.id ?? null;
        doc.removePages(ids);
        if (activeId !== null && removing.has(activeId))
          setActivePageId(nextId);
      }).catch((e) => console.error('Delete pages failed:', e));
    },
    [doc, setActivePageId, ports],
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
      const newId = await runWorkspaceAction(doc, 'Duplicate page', () =>
        doc.duplicatePage(id),
      );
      setActivePageId(newId);
      return newId;
    },
    [doc, setActivePageId],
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
