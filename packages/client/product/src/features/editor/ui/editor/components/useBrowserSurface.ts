import { useCallback, useRef, useState } from 'react';
import type { BrowserSession, BrowserViewRect } from '@/platform/BrowserHost';

import { browserOverlayRegions } from './browserOverlayRegions';
const EMPTY_RECT: BrowserViewRect = { x: 0, y: 0, width: 0, height: 0 };

/** The surface as last measured: its size, density and whether it is laid out on screen at all. */
export interface BrowserSurfaceView {
  readonly width: number;
  readonly height: number;
  /** The display's device pixel ratio, which a capture of the pane is made at. */
  readonly pixelRatio: number;
  /** Laid out with an area. Unlike the guest's visibility, an overlay above it does not count. */
  readonly shown: boolean;
}

/**
 * A native guest cannot be covered by DOM z-index. All shared overlays use the same region composition, preserving the live page.
 * `subscribeView` hears every change of the surface's size, its display's density (the window
 * moved to another screen) or whether it is shown, starting with the current one.
 */
export function useBrowserSurface(session: BrowserSession) {
  const surface = useRef<HTMLDivElement>(null);
  const [views] = useState(createViewChannel);
  // Presentation can replace the portal's DOM while retaining the session.
  // Observe that element's lifetime rather than the component's first mount.
  const surfaceRef = useCallback(
    (element: HTMLDivElement | null) => {
      surface.current = element;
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
        let movingOverlay = false;
        const occlusions = browserOverlayRegions(rect, (overlay) => {
          movingOverlay ||= overlay.hasAttribute(
            'data-browser-animated-overlay',
          );
          if (!overlays.has(overlay)) {
            overlays.add(overlay);
            resize.observe(overlay);
          }
        });
        for (const overlay of overlays) {
          if (!overlay.isConnected) {
            resize.unobserve(overlay);
            overlays.delete(overlay);
          }
        }
        // The surface's own rounding is the single statement of the pane's
        // shape; the native guest copies it rather than knowing about panes.
        const style = getComputedStyle(element);
        const bottomCornerRadius =
          Number.parseFloat(style.borderBottomLeftRadius) || 0;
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
          rect.width > 0 &&
          rect.height > 0 &&
          element.isConnected &&
          style.visibility !== 'hidden';
        const key = `${rect.x}:${rect.y}:${rect.width}:${rect.height}:${bottomCornerRadius}:${visible}:${JSON.stringify(occlusions)}`;
        if (key !== previous) {
          previous = key;
          void session.updateView(bounds, visible, occlusions);
        }
        const shown =
          element.isConnected &&
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility !== 'hidden';
        const pixelRatio = window.devicePixelRatio || 1;
        const viewKey = `${rect.width}:${rect.height}:${pixelRatio}:${shown}`;
        if (viewKey !== previousView) {
          previousView = viewKey;
          views.publish({
            width: rect.width,
            height: rect.height,
            pixelRatio,
            shown,
          });
        }
        // A transform changes the guest's cutout without resizing the overlay.
        if (movingOverlay && !document.hidden) schedule();
      };
      const schedule = () => {
        if (closed) return;
        // WebKit suspends animation frames when the window is occluded. Geometry
        // still belongs to this surface and must reach the native browser then.
        if (document.hidden) {
          if (frame !== null) cancelAnimationFrame(frame);
          measure();
        } else if (frame === null) frame = requestAnimationFrame(measure);
      };
      // A density change resizes nothing on its own; the media query for the current density
      // stops matching when it changes, and is watched again at the new one.
      let density: MediaQueryList | null = null;
      const watchDensity = () => {
        density?.removeEventListener('change', densityChanged);
        density =
          window.matchMedia?.(
            `(resolution: ${window.devicePixelRatio || 1}dppx)`,
          ) ?? null;
        density?.addEventListener('change', densityChanged);
      };
      const densityChanged = () => {
        watchDensity();
        schedule();
      };
      watchDensity();
      const resize = new ResizeObserver(schedule);
      resize.observe(element);
      const mutation = new MutationObserver(schedule);
      mutation.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden', 'aria-hidden'],
      });
      mutation.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['style', 'class'],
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
        density?.removeEventListener('change', densityChanged);
        void session.updateView(EMPTY_RECT, false);
        views.publish({
          width: 0,
          height: 0,
          pixelRatio: window.devicePixelRatio || 1,
          shown: false,
        });
      };
    },
    [session, views],
  );
  return { surface, surfaceRef, subscribeView: views.subscribe };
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
