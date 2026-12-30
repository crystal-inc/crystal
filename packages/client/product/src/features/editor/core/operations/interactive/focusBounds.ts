import {
  mainCanvasViewState,
  type CanvasViewStatePorts,
} from '../../engine/canvasStateBinding';
import {
  fitBoundsToViewport,
  type Bounds,
  type ViewportState,
} from '@repo/engine/geometry';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';
import { onDevicePixels } from '@/features/editor/core/stores/viewport';

/**
 * Animate the canvas viewport to fit a world-space rectangle at ~80% of the visible canvas.
 *
 * The bounds are GIVEN, not resolved from the scene graph, which is the whole reason this exists
 * beside `focusNodes` rather than inside it. Live-draft slots are ghosts on the editor's
 * `LocalScene`; the committed graph has never heard of their ids, so `getFramingBounds` returns
 * nothing for them and a focus routed through `focusNodes` is a guaranteed silent no-op.
 *
 * No-ops when the canvas is not yet measured (zero width or height), same as `focusNodes`.
 * Resolves to the viewport the animation ends at, or `null` for a no-op.
 */
export function focusBounds(
  bounds: Bounds,
  ports: CanvasViewStatePorts = mainCanvasViewState,
): ViewportState | null {
  // The visible rect, not the surface: the surface spans the window and is partly behind the
  // panels. `fitBoundsToViewport` centres in a rect at the origin, so shift its result by the
  // visible offset.
  const visible = getCanvasVisibleRect(ports.viewportSize);
  if (visible.width === 0 || visible.height === 0) return null;
  const target = fitBoundsToViewport(bounds, {
    width: visible.width,
    height: visible.height,
  });
  const end = { ...target, x: target.x + visible.x, y: target.y + visible.y };
  ports.viewport.getState().animateTo(end);
  // A navigation reply describes the visible destination. The animation
  // still needs the exact target for interpolation and later camera steps.
  return onDevicePixels(end);
}
