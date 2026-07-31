import type { ViewportState } from "@repo/engine/geometry";
import type { CanvasVisibleRect } from "@/features/editor/core/stores/canvasViewportSize";

/**
 * E2E viewport preconditions use coordinates local to the canvas the user can
 * see. The renderer surface itself spans the whole window, so its pan includes
 * the visible canvas offset left by the surrounding editor chrome.
 */
export function surfaceViewportForVisibleCanvas(
  viewport: Readonly<ViewportState>,
  visible: Readonly<CanvasVisibleRect>,
): ViewportState {
  return {
    x: viewport.x + visible.x,
    y: viewport.y + visible.y,
    scale: viewport.scale,
  };
}
