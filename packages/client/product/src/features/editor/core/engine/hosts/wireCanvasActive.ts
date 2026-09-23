import type { NativeRenderCoreHost } from '@/platform';

/**
 * Mark the native canvas layer live for as long as the canvas is mounted.
 *
 * The OS keeps the layer sized, so the product reports no geometry — a rect can
 * only be measured inside the webview, whose layout trails a live window resize.
 * What remains is lifecycle: the layer sits behind every route, so it must not
 * paint when no canvas is mounted (the dashboard would otherwise show the
 * render-core background through the page).
 */
export function wireCanvasActive(host: NativeRenderCoreHost): () => void {
  host.setCanvasActive(true);
  // The Metal layer is behind the webview. Clear the page background only
  // while that layer is live; other routes need the opaque page background.
  document.documentElement.classList.add('native-canvas-active');
  return () => {
    document.documentElement.classList.remove('native-canvas-active');
    host.setCanvasActive(false);
  };
}
