/**
 * Page CRUD and reactive page list hooks against the active `WorkspaceDoc`.
 *
 * Each `add/remove/rename` call goes through `doc.labeledTransact(...)` so
 * it lands in the undo stack as a single named entry.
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
import { useActivePageStore } from '../stores/activePage';

interface PageInfo {
  id: string;
  name: string;
}

function pageInfo(p: WorkspacePage): PageInfo {
  return { id: p.id, name: p.name };
}

/** Actions only — stable refs, no re-renders on page changes. */
export function usePageActions() {
  const doc = useWorkspaceDoc();
  const setActivePageId = useActivePageStore((s) => s.setActivePageId);

  const addPage = useCallback(
    (name?: string) => {
      const id = doc.labeledTransact('Add page', () => doc.addPage(name ?? 'Untitled'));
      setActivePageId(id);
      return id;
    },
    [doc, setActivePageId],
  );

  const removePage = useCallback(
    (id: string) => {
      const activeId = useActivePageStore.getState().activePageId;
      doc.labeledTransact('Remove page', () => doc.removePage(id));
      // If we just deleted the active page, fall back to the first
      // remaining page. The structuralVersion bump from removal triggers
      // consumer re-renders; this keeps the scene shim pointed at a
      // live page.
      if (activeId === id) {
        const next = doc.getPages()[0];
        setActivePageId(next?.id ?? null);
      }
    },
    [doc, setActivePageId],
  );

  const renamePage = useCallback(
    (id: string, name: string) => {
      doc.labeledTransact('Rename page', () => doc.renamePage(id, name));
    },
    [doc],
  );

  // Reorder and duplicate aren't part of the WorkspaceDoc API surface yet.
  // Stub them so the UI compiles; wiring them is a follow-up once the
  // underlying operations land in the doc.
  const reorderPages = useCallback((_newOrder: string[]) => {
    console.warn('[usePage] reorderPages is not implemented in the new WorkspaceDoc yet');
  }, []);

  const duplicatePage = useCallback((_id: string) => {
    console.warn('[usePage] duplicatePage is not implemented in the new WorkspaceDoc yet');
  }, []);

  const setActivePage = useCallback(
    (id: string) => setActivePageId(id),
    [setActivePageId],
  );

  const getPages = useCallback(
    (): PageInfo[] => doc.getPages().map(pageInfo),
    [doc],
  );

  const getActivePageId = useCallback(
    (): string => useActivePageStore.getState().activePageId ?? '',
    [],
  );

  return {
    addPage,
    removePage,
    renamePage,
    reorderPages,
    duplicatePage,
    setActivePage,
    getPages,
    getActivePageId,
  };
}

/** Pages list + active page id. Re-renders on page add/remove/rename. */
export function usePages() {
  const doc = useWorkspaceDoc();
  const activePageId = useActivePageStore((s) => s.activePageId);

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
