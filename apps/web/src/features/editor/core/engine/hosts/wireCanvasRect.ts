import type { TauriRenderCoreHostExtras } from './tauriRenderCoreHost';

/**
 * Keep the native Metal layer aligned to the webview canvas: push the canvas
 * element's CSS-pixel bounding rect + `devicePixelRatio` to the host via
 * `set_canvas_rect` once immediately, then on every layout change (a
 * `ResizeObserver` on the canvas). The Rust side converts CSS px → device px
 * and applies the macOS layer-frame FLIP.
 *
 * Coordinates are the raw `getBoundingClientRect()` (CSS px, viewport-relative)
 * — the same units the wasm sizing path reads from the element; conversion is a
 * render-side concern, not the shell's.
 *
 * Returns a dispose fn that disconnects the observer; `mountNative` calls it on
 * teardown / fallback.
 */
export function wireCanvasRect(
  host: TauriRenderCoreHostExtras,
  canvas: HTMLElement,
): () => void {
  const push = (): void => {
    const rect = canvas.getBoundingClientRect();
    host.setCanvasRect(rect.x, rect.y, rect.width, rect.height, window.devicePixelRatio || 1);
  };
  const observer = new ResizeObserver(push);
  observer.observe(canvas);
  push(); // fire once at mount so the layer is placed before the first layout event
  return () => observer.disconnect();
}
