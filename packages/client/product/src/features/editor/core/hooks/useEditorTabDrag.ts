import { useRef, useState } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import {
  StripReorderSession,
  STRIP_DETACH_DISTANCE,
  type DragStartEvent,
  type DragEndEvent,
  type StripReorderState,
} from '@repo/ui-kit/list/drag';
import { useEditorTabsOwner } from './useEditorTabs';
import { useEditorTabActions } from './useEditorTabActions';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { WORK_SURFACE_PANE_INSET } from '@/shared/app-shell/metrics';
import {
  findSpaceCanvasTab,
  spaceDockCards,
  spaceDockCardScale,
  SpaceTabStripDrag,
  type SpaceDockTab,
} from '../editor-space/panelSpaceDock';
import { sameStripList } from '../editor-tabs/tabStripProjection';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useWorkspaceViewIdentity } from '../workspace/workspaceViewIdentity';
import { editorTabWorkspaceKey } from '../editor-tabs/editorTabs';
import { usePageActions } from './usePage';
import { useSpaceDockFlight } from './useSpaceDockFlight';

/** The element a tab occupies in the strip; the strip slides these. */
export const EDITOR_TAB_SLOT_CLASS_NAME = 'editor-tab-slot';
const NO_DOCK_CARDS: ReturnType<typeof spaceDockCards> = [];

export function useEditorTabDrag() {
  const { controller } = useEditorTabsOwner();
  const actions = useEditorTabActions();
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const identity = useWorkspaceViewIdentity();
  const pageActions = usePageActions();
  const stripRef = useRef<HTMLDivElement>(null);
  const flight = useSpaceDockFlight();
  const drag = useRef<{
    id: string;
    session: StripReorderSession;
    source: HTMLElement;
    origin: DOMRect;
    startX: number;
    startY: number;
    strip: SpaceTabStripDrag;
    state: StripReorderState | null;
    x: number;
    y: number;
  } | null>(null);
  const consumed = useRef(false);
  const [dockCards, setDockCards] =
    useState<ReturnType<typeof spaceDockCards>>(NO_DOCK_CARDS);
  const [detached, setDetached] = useState<
    (SpaceDockTab & { sourceId: string }) | null
  >(null);
  const [cardScale, setCardScale] = useState(1);

  const tabOf = (id: string) =>
    controller.getSnapshot().tabs.find((tab) => tab.id === id);
  const dockCardsAt = (x: number, y: number, armed = true) =>
    editor
      ? spaceDockCards(
          editor.workArea,
          editor.panelSpace,
          editor.panelSpaceSplit,
          WORK_SURFACE_PANE_INSET,
          x,
          y,
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
          armed,
        )
      : NO_DOCK_CARDS;
  const targetStripAt = (
    strip: SpaceTabStripDrag,
    tab: NonNullable<ReturnType<typeof tabOf>>,
    x: number,
    y: number,
  ) => {
    const resource = tab.resource;
    const panes = editor?.panelSpace;
    if (!panes || resource.kind === 'split') {
      strip.clear();
      return null;
    }
    return strip.move(x, y, {
      id: tab.id,
      title: tab.title,
      existingIn: (id) =>
        findSpaceCanvasTab(
          panes.find((pane) => pane.id === id)?.tabs ?? [],
          resource,
        )?.adapter.descriptor.viewId,
    });
  };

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

  useWindowEvent('pointermove', (event: PointerEvent) => {
    const current = drag.current;
    if (!current) return;
    const reducedMotion = window.matchMedia?.(
      '(prefers-reduced-motion: reduce)',
    ).matches;
    current.x = event.clientX;
    current.y = event.clientY;
    const liftOrigin =
      !current.state?.detached &&
      current.y >= current.origin.bottom + STRIP_DETACH_DISTANCE &&
      !reducedMotion
        ? current.source.getBoundingClientRect()
        : undefined;
    current.state = current.session.move(current.x, current.y);
    const tab = tabOf(current.id);
    const torn = current.state?.detached ?? false;
    const strip =
      torn && tab
        ? targetStripAt(current.strip, tab, current.x, current.y)
        : null;
    if (!torn) current.strip.clear();
    setDetached(
      torn && tab
        ? {
            sourceId: tab.id,
            title: tab.title,
            slot: strip?.rect,
            browser: tab.resource.kind === 'browser',
            rect: {
              x: current.origin.x + current.x - current.startX,
              y: current.origin.y + current.y - current.startY,
              width: current.origin.width,
              height: current.origin.height,
            },
            from: !strip ? liftOrigin : undefined,
          }
        : null,
    );
    setDockCards(
      tab && tab.resource.kind !== 'split' && (torn || current.state?.pulling)
        ? dockCardsAt(current.x, current.y, torn)
        : NO_DOCK_CARDS,
    );
    setCardScale(
      spaceDockCardScale(reducedMotion ? 0 : current.state.pullProgress, torn),
    );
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
    dockCards,
    detached,
    cardScale,
    tabRef: flight.tabRef,
    consumedByDrag: () => {
      if (!consumed.current) return false;
      consumed.current = false;
      return true;
    },
    onDragStart: (event: DragStartEvent) => {
      consumed.current = true;
      const items = slotsFor(event.sourceId);
      const source = items.find(({ id }) => id === event.sourceId)?.element;
      if (!source) return;
      flight.cancel();
      drag.current = {
        id: event.sourceId,
        strip: new SpaceTabStripDrag(),
        session: new StripReorderSession({
          items,
          sourceId: event.sourceId,
          startX: event.initialX,
          startY: event.initialY,
          keepSourceOnDetach: tabOf(event.sourceId)?.resource.kind === 'canvas',
        }),
        source,
        origin: source.getBoundingClientRect(),
        startX: event.initialX,
        startY: event.initialY,
        state: null,
        x: event.initialX,
        y: event.initialY,
      };
    },
    onDragEnd: (event: DragEndEvent) => {
      const current = drag.current;
      drag.current = null;
      setDockCards(NO_DOCK_CARDS);
      setDetached(null);
      // The browser dispatches a click immediately after pointerup. Only consume
      // that click; a cancelled drag must not swallow a later selection.
      window.setTimeout(() => {
        consumed.current = false;
      }, 0);
      if (!current) return;
      const { session, state } = current;
      const tab = tabOf(current.id);
      const release = () => {
        if (state?.detached && tab?.resource.kind === 'canvas') session.reset();
        else session.cancel();
      };
      if (event.canceled || !tab) {
        current.strip.clear();
        release();
        flight.land({ source: current.source });
        return;
      }
      if (state?.detached) {
        release();
        const strip = targetStripAt(current.strip, tab, current.x, current.y);
        current.strip.clear();
        const target =
          tab.resource.kind === 'split'
            ? undefined
            : (strip?.target ??
              dockCardsAt(current.x, current.y).find((card) => card.hit)
                ?.target);
        const destinationId = target ? actions.dockTab(tab, target) : undefined;
        flight.land({
          source: current.source,
          destinationId,
          newPane: !!destinationId && target?.kind === 'split',
        });
        return;
      }
      current.strip.clear();
      const original = slotsFor(current.id).map((item) => item.id);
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
