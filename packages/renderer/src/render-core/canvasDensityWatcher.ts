// packages/renderer/src/render-core/canvasDensityWatcher.ts
//
// The DISPLAY-DENSITY watcher for `RenderCoreCanvasEngine`: keeps the GL backing
// store in step with live window resizing (`window.resize`, coalesced per frame),
// settled container layout (`ResizeObserver`), AND the device pixel ratio (a
// `(resolution: …dppx)` media query, re-armed per change). It owns only the
// DETECTION; the caller supplies the `apply` callback that does the actual
// backing-store resize + repaint (engine work). The media query catches a monitor
// move between displays of different density (or a browser-zoom step) where the
// CSS size is UNCHANGED, which ResizeObserver misses, leaving the canvas at the
// old density and the browser upscaling the whole frame.

/** A live density watcher. `destroy()` detaches every signal and pending frame. */
export interface CanvasDensityWatcher {
  destroy(): void;
}

/**
 * Install a density watcher over `container`, calling `apply` whenever the window
 * or observed CSS size changes, or the device pixel ratio changes. Live window
 * events are coalesced to one application per animation frame; ResizeObserver
 * remains the authoritative direct reconciliation. `apply` is expected to
 * re-read the dpr, resize the backing store, and repaint. Returns a handle whose
 * `destroy()` detaches every listener and cancels pending resize work.
 */
export function installCanvasDensityWatcher(
  container: HTMLElement,
  apply: (pixels?: ResizeObserverSize) => void,
  box: 'content-box' | 'device-pixel-content-box' = 'content-box',
): CanvasDensityWatcher {
  let disposed = false;
  let measuredDensity: number | undefined;
  let resizeFrame: number | null = null;

  const cancelPendingResizeFrame = (): void => {
    if (resizeFrame === null) return;
    window.cancelAnimationFrame(resizeFrame);
    resizeFrame = null;
  };

  const applyObservedSize: ResizeObserverCallback = ([entry]) => {
    if (disposed) return;
    cancelPendingResizeFrame();
    const pixels = entry?.devicePixelContentBoxSize?.[0];
    measuredDensity = pixels ? window.devicePixelRatio : undefined;
    apply(pixels);
  };

  const scheduleWindowResize = (): void => {
    if (disposed || resizeFrame !== null) return;
    const frameId = window.requestAnimationFrame(() => {
      if (resizeFrame !== frameId) return;
      resizeFrame = null;
      if (!disposed) apply();
    });
    resizeFrame = frameId;
  };

  const resizeObserver = new ResizeObserver(applyObservedSize);
  const physical =
    box === 'device-pixel-content-box' &&
    typeof ResizeObserverEntry === 'function' &&
    'devicePixelContentBoxSize' in ResizeObserverEntry.prototype;
  if (physical) {
    // Includes changes in pixel coverage from a fractional layout shift.
    // Do not overwrite this measurement with a later window resize estimate.
    resizeObserver.observe(container, { box });
  } else {
    resizeObserver.observe(container);
    window.addEventListener('resize', scheduleWindowResize);
  }

  // A change in density can leave the observed size unchanged. A move between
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
      // If the observer already delivered this density, estimating from
      // CSS coordinates again can undo its measurement by a device pixel.
      if (measuredDensity !== window.devicePixelRatio) {
        measuredDensity = undefined;
        apply();
      }
      armDprWatch();
    };
    dprQuery = window.matchMedia(
      `(resolution: ${window.devicePixelRatio || 1}dppx)`,
    );
    dprListener = listener;
    dprQuery.addEventListener('change', listener);
  };
  armDprWatch();

  return {
    destroy(): void {
      disposed = true;
      resizeObserver.disconnect();
      window.removeEventListener('resize', scheduleWindowResize);
      cancelPendingResizeFrame();
      if (dprQuery && dprListener) {
        dprQuery.removeEventListener('change', dprListener);
        dprQuery = null;
        dprListener = null;
      }
    },
  };
}
