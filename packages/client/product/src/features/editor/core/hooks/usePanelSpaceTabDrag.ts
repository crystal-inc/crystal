import { useRef, useState } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import {
  resolveStripPull,
  STRIP_DETACH_DISTANCE,
  type DragEndEvent,
  type DragStartEvent,
} from '@repo/ui-kit/list/drag';
import { WORK_SURFACE_PANE_INSET } from '@/shared/app-shell/metrics';
import {
  findSpaceCanvasTab,
  spaceDockCards,
  spaceDockCardScale,
  SpaceTabStripDrag,
  type ClientRect,
  type SpaceDockCard,
  type SpaceDockTab,
  type SpaceTabDrop,
} from '../editor-space/panelSpaceDock';
import { canvasPageResource } from '../editor-space/editorSpace';
import type {
  EditorPaneContent,
  useEditorSpace,
} from '../workspace/EditorSpaceContext';
import { useSpaceDockFlight } from './useSpaceDockFlight';

type Editor = NonNullable<ReturnType<typeof useEditorSpace>>;
const spaceDetachDistance = STRIP_DETACH_DISTANCE / 2;

interface PanelTabDrag {
  content: EditorPaneContent;
  source: HTMLElement;
  origin: DOMRect;
  bar: DOMRect;
  startX: number;
  startY: number;
  detached: boolean;
  strip: SpaceTabStripDrag;
  target: SpaceTabDrop | null;
  title: string;
  browser: boolean;
  active: boolean;
  closable: boolean;
}

export function usePanelSpaceTabDrag(editor: Editor, area: ClientRect) {
  const drag = useRef<PanelTabDrag | null>(null);
  const flight = useSpaceDockFlight();
  const suppressClick = useRef(false);
  const [preview, setPreview] = useState<{
    tab: SpaceDockTab | null;
    cards: readonly SpaceDockCard[];
    scale: number;
  } | null>(null);

  const trackPointer = ({ clientX: x, clientY: y }: PointerEvent) => {
    const current = drag.current;
    if (!current) return;
    const {
      source,
      content,
      origin,
      bar,
      startX,
      startY,
      strip,
      title,
      browser,
      active,
      closable,
    } = current;
    const reducedMotion = window.matchMedia?.(
      '(prefers-reduced-motion: reduce)',
    ).matches;
    const dx = x - startX;
    const dy = y - startY;
    const pull = resolveStripPull({
      distance: Math.max(
        bar.left - x,
        x - bar.right,
        bar.top - y,
        y - bar.bottom,
        0,
      ),
      dx,
      dy,
      threshold: spaceDetachDistance,
      reducedMotion,
    });
    const liftOrigin =
      !current.detached && pull.detached
        ? source.getBoundingClientRect()
        : undefined;
    source.style.translate = '';
    const page = canvasPageResource(content.adapter.descriptor.resource);
    const snap = strip.move(x, y, {
      id: source.dataset.panelSpaceTab!,
      title,
      width: origin.width,
      liveSource: source,
      existingIn: (paneId) => {
        if (!page) return;
        const pane = editor.panelSpace?.find((pane) => pane.id === paneId);
        if (pane && !pane.tabs.includes(content))
          return findSpaceCanvasTab(pane.tabs, page)?.adapter.descriptor.viewId;
      },
    });
    // Entering another tab strip is an explicit target, even at the pane seam.
    current.detached ||= pull.detached || !!(snap && !snap.showsSource);
    const floating = current.detached && !snap?.showsSource;
    source.toggleAttribute('data-space-tab-aloft', floating);
    if (!current.detached && !snap && (pull.x || pull.y))
      source.style.translate = `${pull.x}px ${pull.y}px`;

    const cards = spaceDockCards(
      area,
      editor.panelSpace,
      editor.panelSpaceSplit,
      WORK_SURFACE_PANE_INSET,
      x,
      y,
      reducedMotion,
      current.detached,
    );
    current.target =
      snap?.target ?? cards.find((card) => card.hit)?.target ?? null;
    setPreview({
      cards,
      scale: spaceDockCardScale(
        reducedMotion ? 0 : pull.progress,
        current.detached,
      ),
      tab: floating
        ? {
            title,
            slot: snap?.rect,
            browser,
            rect: {
              x: origin.x + dx,
              y: origin.y + dy,
              width: origin.width,
              height: origin.height,
            },
            from: !snap && !reducedMotion ? liftOrigin : undefined,
            spaceTab: { active, closable },
          }
        : null,
    });
  };
  useWindowEvent('pointermove', trackPointer);
  useWindowEvent('pointerup', trackPointer, true, true);

  return {
    preview,
    tabRef: flight.tabRef,
    selectTab: (viewId: string) => {
      if (!suppressClick.current) editor.select(viewId);
    },
    onDragStart: ({ sourceId, initialX, initialY }: DragStartEvent) => {
      const source = document
        .getElementById(sourceId)
        ?.closest<HTMLElement>('[data-panel-space-tab]');
      const bar = source
        ?.closest('[data-panel-space-tab-strip]')
        ?.getBoundingClientRect();
      const content = editor.panelSpace
        ?.flatMap((pane) => pane.tabs)
        .find(({ adapter }) => adapter.descriptor.viewId === sourceId);
      if (!source || !bar || !content) return;
      flight.cancel();
      const kind = content.adapter.descriptor.resource.kind;
      drag.current = {
        content,
        source,
        origin: source.getBoundingClientRect(),
        bar,
        startX: initialX,
        startY: initialY,
        detached: false,
        strip: new SpaceTabStripDrag(),
        target: null,
        title: content.adapter.getMetadata?.().title || content.title || 'View',
        browser: kind === 'browser',
        active: !!source.querySelector('[aria-selected="true"]'),
        closable: !!source.querySelector('button:not([role="tab"])'),
      };
      suppressClick.current = true;
    },
    onDragEnd: ({ sourceId, canceled }: DragEndEvent) => {
      const current = drag.current;
      if (!current) return;
      drag.current = null;
      current.strip.clear();
      const target = canceled ? null : current.target;
      const destinationId = target && editor.dockSpaceTab(sourceId, target);
      flight.land({
        source: current.source,
        destinationId: destinationId || undefined,
        newPane: !!destinationId && target?.kind === 'split',
      });
      current.source.removeAttribute('data-space-tab-aloft');
      current.source.style.translate = '';
      setPreview(null);
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 0);
    },
  };
}
