import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { BrowserSession, BrowserViewRect } from '@/platform/BrowserHost';

const OVERLAYS =
  '[role="dialog"], [data-popover-content], [data-context-menu-portal]';
const EMPTY_RECT: BrowserViewRect = { x: 0, y: 0, width: 0, height: 0 };

/** The surface as last measured: its size and whether it is laid out on screen at all. */
export interface BrowserSurfaceView {
  readonly width: number;
  readonly height: number;
  /** Laid out with an area. Unlike the guest's visibility, an overlay above it does not count. */
  readonly shown: boolean;
}

/**
 * A native guest cannot be covered by DOM z-index. Intersecting overlays hide it without closing.
 * `subscribeView` hears every change of the surface's size or of whether it is shown, starting
 * with the current one.
 */
export function useBrowserSurface(session: BrowserSession) {
  const surface = useRef<HTMLDivElement>(null);
  const [views] = useState(createViewChannel);
  useMountEffect(() => {
    const element = surface.current;
    if (!element) return;
    let closed = false;
    let frame: number | null = null;
    let previous = '';
    let previousView = '';
    const overlays = new Set<Element>();
    const measure = () => {
      frame = null;
      if (closed) return;
      const rect = element.getBoundingClientRect();
      const candidates = document.querySelectorAll<HTMLElement>(OVERLAYS);
      let covered = false;
      for (const overlay of candidates) {
        if (!overlays.has(overlay)) {
          overlays.add(overlay);
          resize.observe(overlay);
        }
        const bounds = overlay.getBoundingClientRect();
        if (
          bounds.width > 0 &&
          bounds.height > 0 &&
          bounds.left < rect.right &&
          bounds.right > rect.left &&
          bounds.top < rect.bottom &&
          bounds.bottom > rect.top
        )
          covered = true;
      }
      for (const overlay of overlays) {
        if (!overlay.isConnected) {
          resize.unobserve(overlay);
          overlays.delete(overlay);
        }
      }
      // The surface's own rounding is the single statement of the pane's
      // shape; the native guest copies it rather than knowing about panes.
      const bottomCornerRadius =
        Number.parseFloat(getComputedStyle(element).borderBottomLeftRadius) ||
        0;
      const bounds = {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        bottomCornerRadius,
      };
      const state = session.getSnapshot();
      const visible =
        (!!state.url || state.previewTitle !== undefined) &&
        !state.error &&
        !covered &&
        rect.width > 0 &&
        rect.height > 0 &&
        element.isConnected;
      const key = `${rect.x}:${rect.y}:${rect.width}:${rect.height}:${bottomCornerRadius}:${visible}`;
      if (key === previous) return;
      previous = key;
      void session.updateView(bounds, visible);
      const shown = element.isConnected && rect.width > 0 && rect.height > 0;
      const viewKey = `${rect.width}:${rect.height}:${shown}`;
      if (viewKey !== previousView) {
        previousView = viewKey;
        views.publish({ width: rect.width, height: rect.height, shown });
      }
    };
    const schedule = () => {
      if (!closed && frame === null) frame = requestAnimationFrame(measure);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(element);
    const mutation = new MutationObserver(schedule);
    mutation.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden', 'aria-hidden'],
    });
    const unsubscribe = session.subscribe(schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    void session.readiness.then(schedule, schedule);
    schedule();
    return () => {
      closed = true;
      if (frame !== null) cancelAnimationFrame(frame);
      resize.disconnect();
      mutation.disconnect();
      unsubscribe();
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      void session.updateView(EMPTY_RECT, false);
      views.publish({ width: 0, height: 0, shown: false });
    };
  });
  return { surface, subscribeView: views.subscribe };
}

/** The surface's last view, and who hears the next. */
function createViewChannel() {
  let last: BrowserSurfaceView | null = null;
  const listeners = new Set<(view: BrowserSurfaceView) => void>();
  return {
    publish(view: BrowserSurfaceView) {
      last = view;
      for (const listener of listeners) listener(view);
    },
    subscribe(listener: (view: BrowserSurfaceView) => void) {
      listeners.add(listener);
      if (last) listener(last);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
