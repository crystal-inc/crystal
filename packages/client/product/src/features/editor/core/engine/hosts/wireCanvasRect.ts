import type { NativeRenderCoreHost } from '@/platform';

/**
 * Keep the native Metal layer aligned to the webview canvas: push the canvas
 * element's CSS-pixel bounding rect + `devicePixelRatio` to the host via
 * `set_canvas_rect` once immediately, on every live `window.resize`, then on
 * every settled layout change (a `ResizeObserver` on the canvas). The Rust side
 * converts CSS px → device px and applies the macOS layer-frame FLIP.
 *
 * Coordinates are the raw `getBoundingClientRect()` (CSS px, viewport-relative)
 * — the same units the wasm sizing path reads from the element; conversion is a
 * render-side concern, not the shell's.
 *
 * A `ResizeObserver` fires only on CSS-size changes — dragging the window to a
 * display of different density (or a browser-zoom step) changes `dpr` with the
 * CSS rect UNCHANGED, so the layer's device-px drawable would drift from the
 * screen. We mirror the wasm engine's `armDprWatch` pattern: a `matchMedia`
 * resolution query re-fires `setCanvasRect` on every dpr change, re-arming per
 * change (the query string encodes the CURRENT dpr, so each change needs a fresh
 * query).
 *
 * Returns a dispose function that removes the window listener, disconnects the
 * observer, and tears down the density watch when the native renderer unmounts.
 */
export function wireCanvasRect(
  host: NativeRenderCoreHost,
  canvas: HTMLElement,
): () => void {
  const push = (): void => {
    const rect = canvas.getBoundingClientRect();
    // viewportH lets the native side anchor its bottom-left FLIP to the WEBVIEW
    // bottom — the window content view is taller (macOS title-bar band), so
    // flipping against it would float the layer up and leave a bottom gap.
    host.setCanvasRect(
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      window.devicePixelRatio || 1,
      window.innerHeight || 0,
    );
  };
  const observer = new ResizeObserver(push);
  observer.observe(canvas);
  window.addEventListener('resize', push);

  let dprQuery: MediaQueryList | null = null;
  let dprListener: (() => void) | null = null;
  const armDprWatch = (): void => {
    if (typeof window.matchMedia !== 'function') return; // no-mq env: RO-only
    if (dprQuery && dprListener) dprQuery.removeEventListener('change', dprListener);
    const listener = (): void => {
      push();
      armDprWatch();
    };
    dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    dprListener = listener;
    dprQuery.addEventListener('change', listener);
  };

  push(); // fire once at mount so the layer is placed before the first layout event
  armDprWatch();

  return () => {
    observer.disconnect();
    window.removeEventListener('resize', push);
    if (dprQuery && dprListener) dprQuery.removeEventListener('change', dprListener);
    // Zero the native layer frame so it stops painting once the editor leaves
    // (e.g. navigating back to the workspace picker) — the layer only becomes
    // visible again on the next mount's first push.
    host.setCanvasRect(0, 0, 0, 0, window.devicePixelRatio || 1, 0);
  };
}
