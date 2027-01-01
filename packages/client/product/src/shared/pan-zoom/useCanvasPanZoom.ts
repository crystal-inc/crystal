import {
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import { useWindowEvent } from '@repo/shared/react';
import { nextZoomLevel } from '@repo/engine/geometry';
import { bindPreviewViewportInput } from '@/shared/file-preview/previewViewportInput';
import { nestedScrollContainer } from '@/shared/dom/nestedScroll';
import {
  INITIAL_PAN_ZOOM,
  panBy,
  zoomBy,
  type PanZoom,
} from './boundedPanZoom';
import { bindCanvasSheet } from './canvasSheet';

export type PanZoomLimits = Readonly<{
  minScale: number;
  maxScale: number;
  /** How far the content centre may leave the surface centre, as a share of the surface half-size. */
  travel: number;
}>;

const sheetRef = (element: HTMLElement | null) =>
  element ? bindCanvasSheet(element) : undefined;

/** Space typed into a field, or pressed on a control it activates, stays with that element. */
function spaceBelongsTo(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest(
      'input, textarea, select, button, summary, [role="button"], [role="radio"], [role="checkbox"]',
    ) !== null
  );
}

/** A marquee in the surface's own CSS px, from where the drag started to where it is. */
export type Marquee = Readonly<{
  left: number;
  top: number;
  width: number;
  height: number;
}>;

/**
 * A left press here belongs to what is under it rather than starting a marquee: a control, text
 * meant to be selected, or content that scrolls itself (whose scroll bar may be what was pressed).
 */
function pressBelongsTo(
  target: EventTarget | null,
  surface: HTMLElement,
): boolean {
  return (
    target instanceof Element &&
    (target.closest(
      'a, button, input, textarea, select, summary, [role="button"], [role="radio"], [role="checkbox"], .select-text',
    ) !== null ||
      nestedScrollContainer(target, surface) !== null)
  );
}

/**
 * A surface the reader can pan and zoom like a canvas: scroll or trackpad to pan; pinch,
 * Cmd/Ctrl+wheel or Cmd/Ctrl +, −, 0 to zoom (a plain wheel over content that scrolls itself
 * scrolls it instead); drag with Space held or with the middle button to
 * move: kept inside `limits` so the content never leaves reach. A plain left drag away from a
 * control draws a marquee, as on the canvas. Returns the surface's props, the props of the content
 * centred in it (one sheet: a list that scrolls on it is a `CanvasScrollList`), the view and the
 * marquee.
 */
export function useCanvasPanZoom(
  limits: PanZoomLimits,
  options: Readonly<{
    /**
     * Each marquee change, in client px, with the surface it is drawn on: what the canvas would
     * select under it is the caller's to decide.
     */
    onMarquee?: (rect: DOMRectReadOnly, surface: HTMLElement) => void;
  }> = {},
) {
  const [view, setView] = useState<PanZoom>(INITIAL_PAN_ZOOM);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [panning, setPanning] = useState(false);
  const surface = useRef<HTMLElement | null>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const marqueeDrag = useRef<{
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const [marquee, setMarquee] = useState<Marquee | null>(null);
  const bounds = useCallback(() => {
    const element = surface.current;
    return {
      minScale: limits.minScale,
      maxScale: limits.maxScale,
      maxOffset: {
        x: ((element?.clientWidth ?? 0) / 2) * limits.travel,
        y: ((element?.clientHeight ?? 0) / 2) * limits.travel,
      },
    };
  }, [limits.maxScale, limits.minScale, limits.travel]);

  const ref = useCallback(
    (element: HTMLElement | null) => {
      surface.current = element;
      if (!element) return;
      const unbind = bindPreviewViewportInput(
        element,
        {
          scrollBy: (x, y) =>
            setView((current) => panBy(current, -x, -y, bounds())),
          zoomBy: (factor, anchor) =>
            setView((current) => zoomBy(current, factor, anchor, bounds())),
        },
        { metaZooms: true, yieldsToNestedScroll: true },
      );
      return () => {
        unbind();
        surface.current = null;
      };
    },
    [bounds],
  );

  useWindowEvent('keydown', (event) => {
    if (
      event.code !== 'Space' ||
      event.metaKey ||
      event.ctrlKey ||
      spaceBelongsTo(event.target)
    )
      return;
    // Claimed, so the page does not scroll under the hand.
    event.preventDefault();
    if (!event.repeat) setSpaceHeld(true);
  });
  // Cmd/Ctrl + +, −, 0: the canvas's zoom ladder, about the surface centre.
  useWindowEvent('keydown', (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    const direction =
      event.key === '+' || event.key === '='
        ? 1
        : event.key === '-' || event.key === '_'
          ? -1
          : event.key === '0'
            ? 0
            : null;
    if (direction === null) return;
    event.preventDefault();
    setView((current) => {
      const scale =
        direction === 0 ? 1 : nextZoomLevel(current.scale, direction);
      return zoomBy(current, scale / current.scale, { x: 0, y: 0 }, bounds());
    });
  });
  useWindowEvent('keyup', (event) => {
    if (event.code === 'Space') setSpaceHeld(false);
  });
  useWindowEvent('blur', () => setSpaceHeld(false));

  const surfacePoint = (event: PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  // Capture, so a Space-held press over the content pans instead of clicking it.
  const onPointerDownCapture = (event: PointerEvent<HTMLElement>) => {
    // React also forwards events from dialogs portalled out of the canvas.
    if (
      !(event.target instanceof Node) ||
      !event.currentTarget.contains(event.target)
    )
      return;
    const pans = event.button === 1 || (event.button === 0 && spaceHeld);
    if (!pans) {
      if (
        event.button !== 0 ||
        pressBelongsTo(event.target, event.currentTarget)
      )
        return;
      // Kept from selecting text under the drag, as the canvas is.
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const start = surfacePoint(event);
      marqueeDrag.current = { pointerId: event.pointerId, ...start };
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    setPanning(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const box = marqueeDrag.current;
    if (box && box.pointerId === event.pointerId) {
      const point = surfacePoint(event);
      const next = {
        left: Math.min(box.x, point.x),
        top: Math.min(box.y, point.y),
        width: Math.abs(point.x - box.x),
        height: Math.abs(point.y - box.y),
      };
      setMarquee(next);
      const origin = event.currentTarget.getBoundingClientRect();
      options.onMarquee?.(
        new DOMRectReadOnly(
          origin.left + next.left,
          origin.top + next.top,
          next.width,
          next.height,
        ),
        event.currentTarget,
      );
      return;
    }
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    drag.current = { ...current, x: event.clientX, y: event.clientY };
    setView((view) => panBy(view, dx, dy, bounds()));
  };
  const onPointerEnd = (event: PointerEvent<HTMLElement>) => {
    if (marqueeDrag.current?.pointerId === event.pointerId) {
      marqueeDrag.current = null;
      setMarquee(null);
      return;
    }
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setPanning(false);
  };

  const zoomTo = useCallback(
    (scale: number) =>
      setView((current) =>
        zoomBy(current, scale / current.scale, current.offset, bounds()),
      ),
    [bounds],
  );

  const contentStyle: CSSProperties & Record<`--canvas-${string}`, unknown> = {
    '--canvas-x': `${view.offset.x}px`,
    '--canvas-y': `${view.offset.y}px`,
    '--canvas-scale': view.scale,
    // While the hand is out, the content neither takes the press nor shows its own cursor.
    pointerEvents: spaceHeld || panning ? 'none' : undefined,
  };
  return {
    surfaceProps: {
      ref,
      onPointerDownCapture,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onLostPointerCapture: onPointerEnd,
      style: {
        cursor: panning ? 'grabbing' : spaceHeld ? 'grab' : undefined,
      } satisfies CSSProperties,
    },
    contentProps: {
      ref: sheetRef,
      'data-canvas-sheet': '',
      style: contentStyle,
    },
    view,
    zoomTo,
    marquee,
  };
}
