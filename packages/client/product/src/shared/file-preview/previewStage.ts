import { bindPreviewViewportInput } from './previewViewportInput';

type Point = Readonly<{ x: number; y: number }>;

export type PreviewFlow = 'pages' | 'viewport' | 'scroll-viewport';

/** Scale a fixed layout, never the renderer's font size, pagination or native zoom. */
export function createPreviewStage(
  viewport: HTMLElement,
  extent: HTMLElement,
  content: HTMLElement,
  flow: PreviewFlow,
  onFitChange: (fitted: boolean) => void,
  scrollport?: () => HTMLElement | null,
) {
  let scale = 1;
  let width = 0;
  let height = 0;
  let fitScale = 1;
  let boxWidth = -1;
  let boxHeight = -1;
  let frame = 0;
  let pendingScroll: Point | null = null;
  let pendingInnerScroll: number | null = null;
  const contentHeight = (value: number) =>
    flow === 'pages'
      ? Math.max(height, content.offsetHeight)
      : flow === 'scroll-viewport'
        ? viewport.clientHeight / value
        : height;
  const center = (value: number) =>
    Math.max(0, (viewport.clientWidth - width * value) / 2);
  const centerY = (value: number) =>
    Math.max(0, (viewport.clientHeight - contentHeight(value) * value) / 2);
  const paint = () => {
    frame = 0;
    const visualScale = fitScale * scale;
    // A traditional horizontal scrollbar reduces the height available below.
    extent.style.width = `${Math.max(viewport.clientWidth, width * visualScale)}px`;
    if (flow === 'scroll-viewport') {
      // Expand the scrollport, not its pages: zoom reveals more of the document.
      content.style.height = `${contentHeight(visualScale)}px`;
      content.style.minHeight = '0';
    }
    extent.style.height = `${Math.max(viewport.clientHeight, contentHeight(visualScale) * visualScale)}px`;
    content.style.transform = `translate(${center(visualScale)}px, ${centerY(visualScale)}px) scale(${visualScale})`;
    if (pendingScroll) {
      viewport.scrollLeft = pendingScroll.x;
      viewport.scrollTop = pendingScroll.y;
      pendingScroll = null;
    }
    if (pendingInnerScroll !== null) {
      const inner = scrollport?.();
      if (inner) inner.scrollTop = pendingInnerScroll;
      pendingInnerScroll = null;
    }
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(paint);
  };
  const resize = () => {
    // Border-box dimensions do not oscillate when zoom introduces a scrollbar.
    const nextWidth = viewport.offsetWidth;
    const nextHeight = viewport.offsetHeight;
    if (nextWidth !== boxWidth || nextHeight !== boxHeight) {
      boxWidth = nextWidth;
      boxHeight = nextHeight;
      width = viewport.clientWidth;
      height = viewport.clientHeight;
      content.style.width = `${width}px`;
      content.style.minHeight = `${height}px`;
      content.style.height = flow === 'pages' ? 'auto' : `${height}px`;
    }
    if (flow === 'pages' && content.scrollWidth > width) {
      width = content.scrollWidth;
      content.style.width = `${width}px`;
    }
    fitScale = Math.min(1, viewport.clientWidth / Math.max(1, width));
    schedule();
  };
  const setScale = (next: number, anchor: Point = { x: 0, y: 0 }) => {
    next = Math.max(0.25, Math.min(4, next));
    if (next === scale) return;
    const x = anchor.x + viewport.clientWidth / 2;
    const y = anchor.y + viewport.clientHeight / 2;
    const oldVisualScale = scale * fitScale;
    const nextVisualScale = next * fitScale;
    const scroll = pendingScroll ?? {
      x: viewport.scrollLeft,
      y: viewport.scrollTop,
    };
    if (flow === 'scroll-viewport') {
      const inner = scrollport?.();
      if (inner) {
        pendingInnerScroll =
          (pendingInnerScroll ?? inner.scrollTop) +
          y / oldVisualScale -
          y / nextVisualScale;
      }
    }
    pendingScroll = {
      x: Math.max(
        0,
        Math.min(
          Math.max(0, width * nextVisualScale - viewport.clientWidth),
          ((scroll.x + x - center(oldVisualScale)) * nextVisualScale) /
            oldVisualScale +
            center(nextVisualScale) -
            x,
        ),
      ),
      y: Math.max(
        0,
        Math.min(
          Math.max(
            0,
            contentHeight(nextVisualScale) * nextVisualScale -
              viewport.clientHeight,
          ),
          ((scroll.y + y - centerY(oldVisualScale)) * nextVisualScale) /
            oldVisualScale +
            centerY(nextVisualScale) -
            y,
        ),
      ),
    };
    const wasFitted = scale === 1;
    scale = next;
    if (wasFitted !== (scale === 1)) onFitChange(scale === 1);
    schedule();
  };
  const unbind = bindPreviewViewportInput(viewport, {
    zoomBy: (factor, anchor) => setScale(scale * factor, anchor),
  });
  const observer = new ResizeObserver(resize);
  observer.observe(viewport, { box: 'border-box' });
  if (flow === 'pages') observer.observe(content);
  resize();
  return {
    zoomBy: (factor: number) => setScale(scale * factor),
    fit: () => setScale(1),
    dispose() {
      unbind();
      observer.disconnect();
      cancelAnimationFrame(frame);
    },
  };
}
