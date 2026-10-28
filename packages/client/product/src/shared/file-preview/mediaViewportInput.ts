type Point = Readonly<{ x: number; y: number }>;

/** Scroll intent pans; Ctrl-wheel and WebKit pinch gestures zoom. Owns listener teardown. */
export function bindMediaViewportInput(
  element: HTMLElement,
  actions: {
    scrollBy(x: number, y: number): void;
    zoomBy(factor: number, anchor: Point): void;
  },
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
    consume(event);
    if (gestureScale !== null) return;
    const line =
      event.deltaMode === 1
        ? Number.parseFloat(getComputedStyle(element).lineHeight) || 16
        : 1;
    const rect = event.deltaMode === 2 ? element.getBoundingClientRect() : null;
    const x = event.deltaX * (rect?.width ?? line);
    const y = event.deltaY * (rect?.height ?? line);
    if (event.ctrlKey) actions.zoomBy(Math.exp(-y * 0.002), anchor(event));
    else if (event.shiftKey && x === 0) actions.scrollBy(y, 0);
    else actions.scrollBy(x, y);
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
  element.addEventListener('wheel', wheel, { passive: false });
  element.addEventListener('gesturestart', start, { passive: false });
  element.addEventListener('gesturechange', change, { passive: false });
  element.addEventListener('gestureend', end, { passive: false });
  return () => {
    element.removeEventListener('wheel', wheel);
    element.removeEventListener('gesturestart', start);
    element.removeEventListener('gesturechange', change);
    element.removeEventListener('gestureend', end);
  };
}
