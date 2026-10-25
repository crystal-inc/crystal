import { useCallback, useMemo } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  closePageTabs,
  openPageTab,
  useOpenPageTabsStore,
  visibleOpenPageIds,
} from '../stores/openPageTabs';
import { useWorkspaceViewIdentity } from '../workspace/workspaceViewIdentity';
import { useCanvasPorts } from './useCanvasState';
import { usePageActions, usePages } from './usePage';
import { neighborPageId } from '../operations/pages/neighborPageId';

/**
 * The reader's open page tabs for this workspace — the strip's contents.
 *
 * A page that becomes ACTIVE by any route (a tab, the pages list, a layer
 * reveal, an agent zooming to a frame) is opened, so where the reader is
 * always has a tab and keeps it after they move on.
 */
export function useOpenPageTabs() {
  const identity = useWorkspaceViewIdentity();
  const ports = useCanvasPorts();
  const { pages, activePageId } = usePages();
  const { setActivePage } = usePageActions();
  const open = useOpenPageTabsStore((state) => state.open);
  const setOpen = useOpenPageTabsStore((state) => state.setOpen);
  const setWorkspaceId = useOpenPageTabsStore((state) => state.setWorkspaceId);

  useMountEffect(() => {
    setWorkspaceId(identity.key, identity.legacyKey);
    const keepOpen = (pageId: string | null) => {
      if (!pageId) return;
      const store = useOpenPageTabsStore.getState();
      store.setOpen(openPageTab(store.open, pageId));
    };
    keepOpen(ports.page.getState().activePageId);
    return ports.page.subscribe((next, previous) => {
      if (next.activePageId !== previous.activePageId)
        keepOpen(next.activePageId);
    });
  });

  const pageIds = useMemo(() => pages.map((page) => page.id), [pages]);
  const visibleIds = useMemo(
    () => visibleOpenPageIds(open, pageIds, activePageId),
    [activePageId, open, pageIds],
  );
  const visible = useMemo(() => new Set(visibleIds), [visibleIds]);

  const close = useCallback(
    (closing: readonly string[]) => {
      const closed = closePageTabs(open, pageIds, activePageId, closing);
      if (!closed) return;
      if (closed.nextActivePageId) setActivePage(closed.nextActivePageId);
      setOpen(closed.open);
    },
    [activePageId, open, pageIds, setActivePage, setOpen],
  );

  /** Shows a page: opens its tab and makes it the active page. */
  const show = useCallback(
    (pageId: string) => {
      setOpen(openPageTab(open, pageId));
      setActivePage(pageId);
    },
    [open, setActivePage, setOpen],
  );

  /** The tab that takes over when `leaving` leave the strip and `pageId` with them. */
  const neighbor = useCallback(
    (pageId: string, leaving: ReadonlySet<string>) =>
      neighborPageId(visibleIds, pageId, leaving),
    [visibleIds],
  );

  return {
    visibleIds,
    isOpen: (pageId: string) => visible.has(pageId),
    /** Whether closing these tabs would leave at least one on the strip. */
    canClose: (closing: readonly string[]) =>
      visibleIds.some((id) => !closing.includes(id)),
    close,
    show,
    neighbor,
  };
}
