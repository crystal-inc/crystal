import { useRef, useState } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import {
  StripReorderSession,
  type DragStartEvent,
  type DragEndEvent,
  type StripReorderState,
} from '@repo/ui-kit/list/drag';
import { useEditorTabsOwner } from './useEditorTabs';
import { useEditorTabActions } from './useEditorTabActions';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import {
  resolveSplitDropZone,
  type SplitDropZone,
} from '../editor-space/splitDropZone';
import { WORK_SURFACE_PANE_INSET } from '@/shared/app-shell/metrics';
import { sameStripList } from '../editor-tabs/tabStripProjection';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useWorkspaceViewIdentity } from '../workspace/workspaceViewIdentity';
import {
  editorTabWorkspaceKey,
  oppositeSide,
  type SplitSide,
} from '../editor-tabs/editorTabs';
import { usePageActions } from './usePage';

/** The element a tab occupies in the strip; the strip slides these. */
export const EDITOR_TAB_SLOT_CLASS_NAME = 'editor-tab-slot';

/** A tab pulled off the strip, drawn under the pointer. */
export interface DetachedTab {
  title: string;
  x: number;
  y: number;
}

export function useEditorTabDrag() {
  const { controller } = useEditorTabsOwner();
  const actions = useEditorTabActions();
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const identity = useWorkspaceViewIdentity();
  const pageActions = usePageActions();
  const stripRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: string;
    session: StripReorderSession | null;
    state: StripReorderState | null;
    x: number;
    y: number;
  } | null>(null);
  const consumed = useRef(false);
  const [zone, setZone] = useState<SplitDropZone | null>(null);
  const [detached, setDetached] = useState<DetachedTab | null>(null);

  const tabOf = (id: string) =>
    controller.getSnapshot().tabs.find((tab) => tab.id === id);
  const splitZoneAt = (x: number, y: number) =>
    editor
      ? resolveSplitDropZone(
          { x, y },
          editor.workArea,
          editor.layout,
          WORK_SURFACE_PANE_INSET,
          editor.mainSide,
        )
      : null;

  /** The slots of the list the dragged tab belongs to, in strip order. */
  const slotsFor = (id: string) => {
    const dragged = tabOf(id);
    if (!dragged) return [];
    return Array.from(
      stripRef.current?.querySelectorAll<HTMLElement>('[data-page-tab-id]') ??
        [],
    ).flatMap((row) => {
      const tab = tabOf(row.dataset.pageTabId ?? '');
      const element = row.closest<HTMLElement>(
        `.${EDITOR_TAB_SLOT_CLASS_NAME}`,
      );
      return tab && element && sameStripList(dragged, tab, identity.key)
        ? [{ id: tab.id, element }]
        : [];
    });
  };

  /**
   * The half of the split a drop on `side` leaves empty. Every dragged page
   * lands where it is dropped; dragging the page on screen moves it there, so
   * the empty half is the other one.
   */
  const emptyHalf = (id: string, side: SplitSide): SplitSide =>
    id === controller.getSnapshot().activeTabId ? oppositeSide(side) : side;

  useWindowEvent('pointermove', (event: PointerEvent) => {
    const current = drag.current;
    if (!current) return;
    current.x = event.clientX;
    current.y = event.clientY;
    current.state = current.session?.move(event.clientX, event.clientY) ?? null;
    const tab = tabOf(current.id);
    const torn = current.state?.detached ?? false;
    setDetached(
      torn && tab
        ? { title: tab.title, x: event.clientX, y: event.clientY }
        : null,
    );
    const drop =
      torn && tab && tab.resource.kind !== 'split'
        ? splitZoneAt(event.clientX, event.clientY)
        : null;
    // Over an unsplit work area the page itself moves aside to show the split
    // a drop opens; over a split, the half a drop replaces is marked instead.
    const unsplit = !editor?.sidePaneShown;
    setZone(drop && !unsplit ? drop : null);
    editor?.previewSplitDrop(
      drop && unsplit && tab ? emptyHalf(tab.id, drop.side) : null,
    );
  });

  /** Commit `order` for the dragged tab's list. */
  const commitOrder = (id: string, order: readonly string[]) => {
    const tab = tabOf(id);
    if (!tab) return;
    const next = order[order.indexOf(id) + 1];
    const nextTab = next ? tabOf(next) : undefined;
    // The open document's pages follow its own order: moving one reorders
    // the document's pages.
    if (
      tab.resource.kind === 'canvas' &&
      editorTabWorkspaceKey(tab.resource) === identity.key
    ) {
      const pageId = tab.resource.pageId;
      const ids = doc
        .getPages()
        .map((page) => page.id)
        .filter((value) => value !== pageId);
      const before =
        nextTab?.resource.kind === 'canvas'
          ? ids.indexOf(nextTab.resource.pageId)
          : -1;
      ids.splice(before === -1 ? ids.length : before, 0, pageId);
      pageActions.reorderPages(ids);
      return;
    }
    controller.move(id, nextTab?.id ?? null);
  };

  return {
    stripRef,
    zone,
    detached,
    consumedByDrag: () => {
      if (!consumed.current) return false;
      consumed.current = false;
      return true;
    },
    onDragStart: (event: DragStartEvent) => {
      consumed.current = true;
      const items = slotsFor(event.sourceId);
      drag.current = {
        id: event.sourceId,
        session: items.some((item) => item.id === event.sourceId)
          ? new StripReorderSession({
              items,
              sourceId: event.sourceId,
              startX: event.initialX,
              startY: event.initialY,
            })
          : null,
        state: null,
        x: event.initialX,
        y: event.initialY,
      };
    },
    onDragEnd: (event: DragEndEvent) => {
      const current = drag.current;
      drag.current = null;
      setZone(null);
      setDetached(null);
      editor?.previewSplitDrop(null);
      // The browser dispatches a click immediately after pointerup. Only consume
      // that click; a cancelled drag must not swallow a later selection.
      window.setTimeout(() => {
        consumed.current = false;
      }, 0);
      if (!current) return;
      const { session, state } = current;
      const tab = tabOf(current.id);
      if (event.canceled || !tab) {
        session?.cancel();
        return;
      }
      if (state?.detached) {
        const drop = splitZoneAt(current.x, current.y);
        session?.cancel();
        if (drop && tab.resource.kind !== 'split')
          actions.dropOnSide(tab, drop.side);
        return;
      }
      const original = slotsFor(current.id).map((item) => item.id);
      const order = state?.order ?? original;
      if (order.join() === original.join()) {
        session?.cancel();
        return;
      }
      commitOrder(current.id, order);
      session?.settle(order);
    },
  };
}
