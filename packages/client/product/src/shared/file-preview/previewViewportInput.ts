import { nestedScrollContainer } from '@/shared/dom/nestedScroll';

type Point = Readonly<{ x: number; y: number }>;

/** Shared preview input: native document scrolling or explicit media panning; pinch zooms. */
export function bindPreviewViewportInput(
  element: HTMLElement,
  actions: {
    scrollBy?(x: number, y: number): void;
    zoomBy(factor: number, anchor: Point): void;
  },
  options: Readonly<{
    /** Cmd+wheel zooms too, as on the canvas; a preview keeps Cmd for the system. */
    metaZooms?: boolean;
    /**
     * A plain wheel over content that scrolls itself (a list, a code block) scrolls that content
     * instead of moving the surface; zooming still belongs to the surface.
     */
    yieldsToNestedScroll?: boolean;
  }> = {},
) {
  let gestureScale: number | null = null;
  const consume = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const anchor = (event: Event): Point => {
    const rect = element.getBoundingClientRect();
    const x: unknown = Reflect.get(event, 'clientX');
    const y: unknown = Reflect.get(event, 'clientY');
    return {
      x:
        typeof x === 'number' && Number.isFinite(x)
          ? x - rect.left - rect.width / 2
          : 0,
      y:
        typeof y === 'number' && Number.isFinite(y)
          ? y - rect.top - rect.height / 2
          : 0,
    };
  };
  const wheel = (event: WheelEvent) => {
    const zooming =
      event.ctrlKey || (options.metaZooms === true && event.metaKey);
    if (!zooming && gestureScale === null && !actions.scrollBy) return;
    if (
      !zooming &&
      gestureScale === null &&
      options.yieldsToNestedScroll === true &&
      nestedScrollContainer(
        event.target,
        element,
        Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey
          ? 'x'
          : 'y',
      )
    )
      return;
    consume(event);
    if (gestureScale !== null) return;
    const line =
      event.deltaMode === 1
        ? Number.parseFloat(getComputedStyle(element).lineHeight) || 16
        : 1;
    const rect = event.deltaMode === 2 ? element.getBoundingClientRect() : null;
    const x = event.deltaX * (rect?.width ?? line);
    const y = event.deltaY * (rect?.height ?? line);
    if (zooming) actions.zoomBy(Math.exp(-y * 0.002), anchor(event));
    else if (event.shiftKey && x === 0) actions.scrollBy?.(y, 0);
    else actions.scrollBy?.(x, y);
  };
  const start = (event: Event) => {
    consume(event);
    gestureScale = 1;
  };
  const change = (event: Event) => {
    if (gestureScale === null) return;
    consume(event);
    const scale: unknown = Reflect.get(event, 'scale');
    if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0)
      return;
    actions.zoomBy(scale / gestureScale, anchor(event));
    gestureScale = scale;
  };
  const end = (event: Event) => {
    consume(event);
    gestureScale = null;
  };
  element.addEventListener('wheel', wheel, { passive: false, capture: true });
  element.addEventListener('gesturestart', start, {
    passive: false,
    capture: true,
  });
  element.addEventListener('gesturechange', change, {
    passive: false,
    capture: true,
  });
  element.addEventListener('gestureend', end, {
    passive: false,
    capture: true,
  });
  return () => {
    element.removeEventListener('wheel', wheel, true);
    element.removeEventListener('gesturestart', start, true);
    element.removeEventListener('gesturechange', change, true);
    element.removeEventListener('gestureend', end, true);
  };
}
