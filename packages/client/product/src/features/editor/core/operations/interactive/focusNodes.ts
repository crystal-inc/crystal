import {
  mainCanvasViewState,
  type CanvasViewStatePorts,
} from '../../engine/canvasStateBinding';
import { getUnionWorldBounds } from '@repo/engine/geometry';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { focusBounds } from './focusBounds';

/**
 * Animate the canvas viewport to fit `ids` (world-space union) at ~80%
 * of the canvas. Mirror of `createPresetFrameFromViewport`'s session-state
 * pattern: read viewport-side state, delegate to engine primitives, write
 * back via the viewport store's `animateTo`.
 *
 * This function's own job is the RESOLUTION — ids to a world rectangle; the framing itself belongs
 * to `focusBounds`, which callers holding a rectangle already (a projected overlay, a measured
 * region) reach for directly.
 *
 * No-ops when:
 *   - `ids` is empty,
 *   - no node in `ids` resolves to a non-degenerate bounds,
 *   - canvas size is not yet measured (zero width or height).
 */
export function focusNodes(
  ids: readonly string[],
  ports: CanvasViewStatePorts = mainCanvasViewState,
): void {
  if (ids.length === 0) return;
  const bounds = getUnionWorldBounds(
    ports.scene.getState().graph ?? requireGraph(),
    ids,
  );
  if (!bounds) return;
  focusBounds(bounds, ports);
}
