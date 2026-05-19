/**
 * Page CRUD and reactive page list hooks against the active `WorkspaceDoc`.
 *
 * Each `add/remove/rename` call goes through `doc.atomic(...)` so
 * it lands in the undo stack as a single named entry.
 *
 * Listing pages piggybacks on the scene store's `structuralVersion` — any
 * page add/remove mutates the Y.Doc which in turn wakes scene-level
 * observers. That's coarser than strictly necessary (unrelated node-add
 * also bumps it) but triggering a re-render of the page list on an
 * unrelated node change is cheap and strictly safe.
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react';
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
    async (name?: string): Promise<string> => {
      const id = await doc.atomic('Add page', () => doc.addPage(name ?? 'Untitled'));
      setActivePageId(id);
      return id;
    },
    [doc, setActivePageId],
  );

  const removePage = useCallback(
    (id: string) => {
      const activeId = useActivePageStore.getState().activePageId;
      // Post-action logic runs inside the atomic fn so we stay fire-and-forget.
      doc.atomic('Remove page', () => {
        doc.removePage(id);
        // If we just deleted the active page, fall back to the first
        // remaining page. The structuralVersion bump from removal triggers
        // consumer re-renders; this keeps the scene shim pointed at a
        // live page.
        if (activeId === id) {
          const next = doc.getPages()[0];
          setActivePageId(next?.id ?? null);
        }
      }).catch((e) => console.error('Remove page failed:', e));
    },
    [doc, setActivePageId],
  );

  const renamePage = useCallback(
    (id: string, name: string) => {
      doc.atomic('Rename page', () => doc.renamePage(id, name)).catch((e) =>
        console.error('Rename page failed:', e),
      );
    },
    [doc],
  );

  const reorderPages = useCallback(
    (newOrder: readonly string[]) => {
      doc.atomic('Reorder pages', () => doc.reorderPages(newOrder)).catch((e) =>
        console.error('Reorder pages failed:', e),
      );
    },
    [doc],
  );

  const duplicatePage = useCallback(
    async (id: string): Promise<string> => {
      const newId = await doc.atomic('Duplicate page', () => doc.duplicatePage(id));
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
  const setActivePageId = useActivePageStore((s) => s.setActivePageId);

  // `getPages()` returns a cached array that's invalidated on every page
  // mutation by the doc. useSyncExternalStore's === comparison keeps
  // things stable between unrelated renders.
  const pages = useSyncExternalStore(
    useCallback((cb) => doc.subscribePages(cb), [doc]),
    useCallback(() => doc.getPages(), [doc]),
  );

  // Self-correcting active page: if the stored id is null or stale (page
  // removed, workspace switched), fall back to the first available page so
  // the UI always shows one page as active. Bootstrap normally seeds this
  // on mount, but HMR/StrictMode can momentarily desync the singleton store.
  const firstId = pages[0]?.id ?? null;
  const isStored = activePageId !== null && pages.some((p) => p.id === activePageId);
  const effectiveId = isStored ? activePageId : firstId;

  useEffect(() => {
    if (effectiveId !== activePageId) {
      setActivePageId(effectiveId);
    }
  }, [effectiveId, activePageId, setActivePageId]);

  // Map shadow shape to the plain PageInfo the UI expects. Re-wraps on
  // every render, but the shape is tiny and consumers memoize downstream.
  return { pages: pages.map(pageInfo), activePageId: effectiveId };
}
