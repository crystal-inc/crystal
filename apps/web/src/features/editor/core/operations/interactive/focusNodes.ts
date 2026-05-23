import { fitBoundsToViewport, getUnionWorldBounds } from '@repo/engine/geometry';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';

/**
 * Animate the canvas viewport to fit `ids` (world-space union) at ~80%
 * of the canvas. Mirror of `createPresetFrameFromViewport`'s session-state
 * pattern: read viewport-side state, delegate to engine primitives, write
 * back via the viewport store's `animateTo`.
 *
 * No-ops when:
 *   - `ids` is empty,
 *   - no node in `ids` resolves to a non-degenerate bounds,
 *   - canvas size is not yet measured (zero width or height).
 */
export function focusNodes(ids: readonly string[]): void {
  if (ids.length === 0) return;
  const bounds = getUnionWorldBounds(requireGraph(), ids);
  if (!bounds) return;
  const { width, height } = useCanvasViewportSizeStore.getState();
  if (width === 0 || height === 0) return;
  const target = fitBoundsToViewport(bounds, { width, height });
  useViewportStore.getState().animateTo(target);
}
