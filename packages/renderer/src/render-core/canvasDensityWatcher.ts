// packages/renderer/src/render-core/canvasDensityWatcher.ts
//
// The DISPLAY-DENSITY watcher for `RenderCoreCanvasEngine`: keeps the GL backing
// store in step with the container's CSS size (ResizeObserver) AND with the
// device pixel ratio (a `(resolution: …dppx)` media query, re-armed per change).
// It owns only the DETECTION; the caller supplies the `apply` callback that does
// the actual backing-store resize + repaint (engine work). ResizeObserver fires
// on CSS-size changes; the media query catches a monitor move between displays
// of different density (or a browser-zoom step) where the CSS size is UNCHANGED
// — which ResizeObserver misses, leaving the canvas at the old density and the
// browser upscaling the whole frame (uniform blur on every node kind).

/** A live density watcher. `destroy()` detaches the observer + media query. */
export interface CanvasDensityWatcher {
  destroy(): void;
}

/**
 * Install a density watcher over `container`, calling `apply` whenever the CSS
 * size OR the device pixel ratio changes. `apply` is expected to re-read the dpr,
 * resize the backing store, and repaint (the engine's own density logic — it
 * guards its own teardown). Returns a handle whose `destroy()` detaches both the
 * ResizeObserver and the (re-armed) dpr media-query listener.
 */
export function installCanvasDensityWatcher(
  container: HTMLElement,
  apply: () => void,
): CanvasDensityWatcher {
  let disposed = false;

  const resizeObserver = new ResizeObserver(apply);
  resizeObserver.observe(container);

  // ResizeObserver fires only on CSS-size changes — a monitor move between
  // displays of different density (or a browser-zoom step) changes the dpr
  // with the CSS size UNCHANGED. Watch the dpr via a resolution media query,
  // re-arming per change (the query string encodes the CURRENT dpr, so each
  // change needs a new query).
  let dprQuery: MediaQueryList | null = null;
  let dprListener: (() => void) | null = null;

  const armDprWatch = (): void => {
    if (disposed) return;
    if (typeof window.matchMedia !== 'function') return; // no-mq env: RO-only
    if (dprQuery && dprListener) {
      dprQuery.removeEventListener('change', dprListener);
    }
    const listener = (): void => {
      if (disposed) return;
      apply();
      armDprWatch();
    };
    dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    dprListener = listener;
    dprQuery.addEventListener('change', listener);
  };
  armDprWatch();

  return {
    destroy(): void {
      disposed = true;
      resizeObserver.disconnect();
      if (dprQuery && dprListener) {
        dprQuery.removeEventListener('change', dprListener);
        dprQuery = null;
        dprListener = null;
      }
    },
  };
}
