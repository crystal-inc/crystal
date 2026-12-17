import { screenDistanceToWorld } from '../geometry/coordinates';
import type { ViewportState } from '../geometry/types';

/**
 * How far apart two gaps may be and still be marked equal, in world units.
 *
 * Half a screen pixel: two gaps that differ by less cannot be told apart on
 * screen. Never more than half a canvas unit, so zooming out does not mark
 * gaps whose numbers visibly differ; zooming in only tightens it.
 */
export function getEqualSpacingTolerance(viewport: ViewportState): number {
  return Math.min(0.5, screenDistanceToWorld(0.5, viewport));
}
