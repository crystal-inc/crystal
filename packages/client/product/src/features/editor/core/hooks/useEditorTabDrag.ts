import { useRef, useState } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import {
  StripReorderSession,
  type DragStartEvent,
  type DragEndEvent,
  type StripReorderState,
} from '@repo/ui-kit/list/drag';
import { useEditorTabsOwner } from './useEditorTabs';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { usePageActions } from './usePage';

/** The element a tab occupies in the strip; the strip slides these. */
export const EDITOR_TAB_SLOT_CLASS_NAME = 'editor-tab-slot';

/** Reorders the strip's page tabs, which reorders the document's pages. */
export function useEditorTabDrag() {
  const { controller } = useEditorTabsOwner();
  const doc = useWorkspaceDoc();
  const pageActions = usePageActions();
  const stripRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: string;
    session: StripReorderSession;
    state: StripReorderState | null;
    x: number;
    y: number;
  } | null>(null);
  const [detachedId, setDetachedId] = useState<string | null>(null);

  const tabOf = (id: string) =>
    controller.getSnapshot().tabs.find((tab) => tab.id === id);

  /** The strip's slots, in strip order. */
  const slots = () =>
    Array.from(
      stripRef.current?.querySelectorAll<HTMLElement>('[data-page-tab-id]') ??
        [],
    ).flatMap((row) => {
      const tab = tabOf(row.dataset.pageTabId ?? '');
      const element = row.closest<HTMLElement>(
        `.${EDITOR_TAB_SLOT_CLASS_NAME}`,
      );
      return tab && element ? [{ id: tab.id, element }] : [];
    });

  useWindowEvent('pointermove', (event: PointerEvent) => {
    const current = drag.current;
    if (!current) return;
    current.x = event.clientX;
    current.y = event.clientY;
    current.state = current.session.move(current.x, current.y);
    setDetachedId(current.state.detached ? current.id : null);
  });

  // DragManager can activate after our pointermove listener has already run.
  // Capture the release position before its pointerup handler commits the drop.
  useWindowEvent(
    'pointerup',
    ({ clientX, clientY }) => {
      const current = drag.current;
      if (!current || (current.x === clientX && current.y === clientY)) return;
      current.x = clientX;
      current.y = clientY;
      current.state = current.session.move(clientX, clientY);
    },
    true,
    true,
  );

  /** Moving a page's tab reorders the document's pages. */
  const commitOrder = (id: string, order: readonly string[]) => {
    const tab = tabOf(id);
    if (!tab) return;
    const next = order[order.indexOf(id) + 1];
    const nextTab = next ? tabOf(next) : undefined;
    const pageId = tab.resource.pageId;
    const ids = doc
      .getUserPages()
      .map((page) => page.id)
      .filter((value) => value !== pageId);
    const before = nextTab ? ids.indexOf(nextTab.resource.pageId) : -1;
    ids.splice(before === -1 ? ids.length : before, 0, pageId);
    pageActions.reorderPages(ids);
  };

  return {
    stripRef,
    detachedId,
    onDragStart: (event: DragStartEvent) => {
      const items = slots();
      if (!items.some(({ id }) => id === event.sourceId)) return;
      drag.current = {
        id: event.sourceId,
        session: new StripReorderSession({
          items,
          sourceId: event.sourceId,
          startX: event.initialX,
          startY: event.initialY,
          keepSourceOnDetach: true,
        }),
        state: null,
        x: event.initialX,
        y: event.initialY,
      };
    },
    onDragEnd: (event: DragEndEvent) => {
      const current = drag.current;
      drag.current = null;
      setDetachedId(null);
      if (!current) return;
      const { session, state } = current;
      // A page torn off the strip has nowhere else to go: it returns.
      if (event.canceled || !tabOf(current.id) || state?.detached) {
        if (state?.detached) session.reset();
        else session.cancel();
        return;
      }
      const original = slots().map((item) => item.id);
      const order = state?.order ?? original;
      if (order.join() === original.join()) {
        session.cancel();
        return;
      }
      commitOrder(current.id, order);
      session.settle(order);
    },
  };
}
