import { useCallback } from 'react';
import type { BrowserSession, BrowserViewRect } from '@/platform';
import { browserOverlayRegions } from './browserOverlayRegions';

const EMPTY_RECT: BrowserViewRect = { x: 0, y: 0, width: 0, height: 0 };

/**
 * How far the container's rounded corners cut into the page, which no CSS can
 * clip: only a corner the page actually reaches, so one beside the chat stays
 * square.
 */
function bottomCorners(element: HTMLElement): [number, number] {
  const container = element.closest('[data-work-surface-frame-surface]');
  if (!container) return [0, 0];
  const page = element.getBoundingClientRect();
  const frame = container.getBoundingClientRect();
  if (Math.abs(page.bottom - frame.bottom) >= 1) return [0, 0];
  const { borderBottomLeftRadius, borderBottomRightRadius } =
    getComputedStyle(container);
  const radius = (gap: number, value: string) =>
    Math.abs(gap) < 1 ? Number.parseFloat(value) || 0 : 0;
  return [
    radius(page.left - frame.left, borderBottomLeftRadius),
    radius(page.right - frame.right, borderBottomRightRadius),
  ];
}

/**
 * Keeps a session's native page over the element the returned ref is on: its
 * box and corners, whether there is a page to show, and the holes the editor's
 * overlays cut in it. Without an element the page is hidden, not closed.
 */
export function useBrowserSurface(session: BrowserSession) {
  return useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      let closed = false;
      let frame: number | null = null;
      let previous = '';
      const overlays = new Set<Element>();
      const measure = () => {
        frame = null;
        if (closed) return;
        const { x, y, width, height } = element.getBoundingClientRect();
        const { regions, moving } = browserOverlayRegions(
          new DOMRect(x, y, width, height),
          (overlay) => {
            if (overlays.has(overlay)) return;
            overlays.add(overlay);
            resize.observe(overlay);
          },
        );
        for (const overlay of overlays) {
          if (overlay.isConnected) continue;
          resize.unobserve(overlay);
          overlays.delete(overlay);
        }
        const { url, error } = session.getSnapshot();
        const visible =
          !!url &&
          !error &&
          width > 0 &&
          height > 0 &&
          getComputedStyle(element).visibility !== 'hidden';
        const placed = {
          x,
          y,
          width,
          height,
          bottomCorners: bottomCorners(element),
        };
        const key = JSON.stringify([placed, visible, regions]);
        if (key !== previous) {
          previous = key;
          void session.updateView(placed, visible, regions);
        }
        // A transform moves an overlay's hole without resizing the overlay.
        if (moving && !document.hidden) schedule();
      };
      const schedule = () => {
        if (closed) return;
        // WebKit suspends animation frames when the window is occluded. The
        // native page must still follow its box then.
        if (document.hidden) {
          if (frame !== null) cancelAnimationFrame(frame);
          measure();
        } else if (frame === null) frame = requestAnimationFrame(measure);
      };
      const resize = new ResizeObserver(schedule);
      resize.observe(element);
      const mutation = new MutationObserver(schedule);
      mutation.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden', 'aria-hidden'],
      });
      const overlayAnimationChanged = (event: AnimationEvent) => {
        if (event.target instanceof Element && overlays.has(event.target))
          schedule();
      };
      const unsubscribe = session.subscribe(schedule);
      document.addEventListener('visibilitychange', schedule);
      document.addEventListener(
        'animationstart',
        overlayAnimationChanged,
        true,
      );
      document.addEventListener('animationend', overlayAnimationChanged, true);
      window.addEventListener('resize', schedule);
      window.addEventListener('scroll', schedule, true);
      void session.readiness.then(schedule, schedule);
      measure();
      return () => {
        closed = true;
        if (frame !== null) cancelAnimationFrame(frame);
        resize.disconnect();
        mutation.disconnect();
        unsubscribe();
        document.removeEventListener('visibilitychange', schedule);
        document.removeEventListener(
          'animationstart',
          overlayAnimationChanged,
          true,
        );
        document.removeEventListener(
          'animationend',
          overlayAnimationChanged,
          true,
        );
        window.removeEventListener('resize', schedule);
        window.removeEventListener('scroll', schedule, true);
        void session.updateView(EMPTY_RECT, false);
      };
    },
    [session],
  );
}
