import { useRef, useState } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import {
  resolveStripPull,
  STRIP_DETACH_DISTANCE,
  type DragEndEvent,
  type DragStartEvent,
} from '@repo/ui-kit/list/drag';
import {
  codeDockCards,
  codeDockTarget,
  spaceDockCardScale,
  type ClientRect,
  type CodeDockTarget,
  type SpaceDockCard,
  type SpaceDockTab,
} from '../editor-space/panelSpaceDock';
import { useCodeModeOwner } from './CodeModeContext';
import type { CodeModeTab } from './codeModePresentation';

export function useCodeModeTabDrag(
  views: ReadonlyMap<string, CodeModeTab>,
  drop: (view: CodeModeTab) => void,
) {
  const owner = useCodeModeOwner();
  const tabRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    view: CodeModeTab;
    source: HTMLElement;
    origin: DOMRect;
    bar: DOMRect;
    x: number;
    y: number;
    detached: boolean;
    target?: CodeDockTarget;
    title: string;
  } | null>(null);
  const [preview, setPreview] = useState<{
    cards: readonly SpaceDockCard<CodeDockTarget>[];
    tab: SpaceDockTab | null;
    scale: number;
    pipHit: ClientRect | null;
  } | null>(null);

  const track = ({ clientX: x, clientY: y }: PointerEvent) => {
    const current = drag.current;
    if (!current || !owner) return;
    const dx = x - current.x;
    const dy = y - current.y;
    const bar = current.bar;
    const reduced = window.matchMedia?.(
      '(prefers-reduced-motion: reduce)',
    ).matches;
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
      threshold: STRIP_DETACH_DISTANCE / 2,
      reducedMotion: reduced,
    });
    current.detached ||= pull.detached;
    current.source.toggleAttribute('data-space-tab-aloft', current.detached);
    current.source.style.translate =
      current.detached || (!pull.x && !pull.y) ? '' : `${pull.x}px ${pull.y}px`;
    const pip = current.detached ? owner.getPipDropRect() : null;
    const pipHit = codeDockTarget([], pip, x, y) ? pip : null;
    const cards = codeDockCards(
      owner.getBounds().preview,
      x,
      y,
      reduced,
      current.detached,
    );
    current.target = codeDockTarget(cards, pip, x, y);
    setPreview({
      cards: pipHit ? cards.map((card) => ({ ...card, hit: false })) : cards,
      scale: spaceDockCardScale(reduced ? 0 : pull.progress, current.detached),
      pipHit,
      tab: current.detached
        ? {
            title: current.title,
            browser:
              current.view.kind === 'browser' && current.view.id !== null,
            rect: {
              x: current.origin.x + dx,
              y: current.origin.y + dy,
              width: current.origin.width,
              height: current.origin.height,
            },
          }
        : null,
    });
  };
  useWindowEvent('pointermove', track);
  useWindowEvent('pointerup', track, true, true);

  return {
    preview,
    tabRef,
    onDragStart({ sourceId, initialX, initialY }: DragStartEvent) {
      const view = views.get(sourceId);
      const button = document.getElementById(sourceId);
      const source = button?.closest<HTMLElement>('[data-panel-space-tab]');
      const bar = source?.closest('[role="tablist"]')?.getBoundingClientRect();
      if (!view || !source || !bar || !owner) return;
      drag.current = {
        view,
        source,
        bar,
        origin: source.getBoundingClientRect(),
        x: initialX,
        y: initialY,
        detached: false,
        title: button?.textContent?.trim() || 'View',
      };
    },
    onDragEnd({ canceled }: DragEndEvent) {
      const current = drag.current;
      if (!current) return;
      drag.current = null;
      current.source.removeAttribute('data-space-tab-aloft');
      current.source.style.translate = '';
      setPreview(null);
      if (!canceled && current.target) drop(current.view);
    },
  };
}
