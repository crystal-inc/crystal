import type { WorkspacePreviewRenderer } from './types';
import { createBrowserWorkspacePreviewRenderer } from './WebWorkspacePreviewRenderer';

/**
 * The offscreen renderer that bakes workspace cards.
 *
 * It is WebGL/WASM rather than web-only: it allocates its OWN detached canvas,
 * so it never competes for the surface the editor draws on, and every host that
 * runs the product in a webview can use it — including the Tauri application,
 * whose build prepares the same WASM artifact.
 *
 * The cost is that a host already driving a native renderer ends up with a
 * second one resident while previews are being baked. That is a real cost, not
 * a correctness problem, and the fix is to bake the OPEN document through the
 * renderer that host already has — see the preview fast-path spec — not to give
 * that host no previews at all.
 *
 * `null` remains a legal answer for a host with no WebGL at all: the provider
 * then publishes a runtime without a generator, and previews baked elsewhere
 * still load and display.
 */
export function createWorkspacePreviewRenderer(options: {
  createCanvas(): HTMLCanvasElement;
} = {
  createCanvas: () => document.createElement('canvas'),
}): WorkspacePreviewRenderer | null {
  try {
    const canvas = options.createCanvas();
    if (!canvas.getContext('webgl2')) return null;
    return createBrowserWorkspacePreviewRenderer(canvas);
  } catch {
    return null;
  }
}
