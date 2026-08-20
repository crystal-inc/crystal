import { fitBoundsToViewport, type Bounds } from '@repo/engine/geometry';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

/**
 * Animate the canvas viewport to fit a world-space rectangle at ~80% of the visible canvas.
 *
 * The bounds are GIVEN, not resolved from the scene graph — which is the whole reason this exists
 * beside `focusNodes` rather than inside it. Live-draft slots are ghosts on the editor's
 * `LocalScene`; the committed graph has never heard of their ids, so `getUnionWorldBounds` returns
 * nothing for them and a focus routed through `focusNodes` is a guaranteed silent no-op.
 *
 * No-ops when the canvas is not yet measured (zero width or height), same as `focusNodes`.
 */
export function focusBounds(bounds: Bounds): void {
  // The visible rect, not the surface — the surface spans the window and is partly behind the
  // panels. `fitBoundsToViewport` centres in a rect at the origin, so shift its result by the
  // visible offset.
  const visible = getCanvasVisibleRect();
  if (visible.width === 0 || visible.height === 0) return;
  const target = fitBoundsToViewport(bounds, {
    width: visible.width,
    height: visible.height,
  });
  useViewportStore
    .getState()
    .animateTo({ ...target, x: target.x + visible.x, y: target.y + visible.y });
}
