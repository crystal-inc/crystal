import type { Bounds } from '../geometry/types';
import { shouldAlwaysPixelSnap } from '../nodes/typeConfig/accessors';
import type { BaseNode } from '../nodes/types';

export interface PixelGridSnapOptions {
  /** The user's pixel-grid preference (default ON at the call site). */
  enabled: boolean;
  /** Force snapping regardless of `enabled` — containers stay pixel-aligned
   *  even when the preference is off (Figma behavior). */
  alwaysSnap: boolean;
}

/**
 * Snap a bounds box to the integer pixel grid. When `enabled || alwaysSnap`,
 * x/y/width/height are each rounded to the nearest whole pixel; otherwise the
 * input is returned unchanged (same reference).
 *
 * Pure — this is a commit-time round (the FINAL transform is integer), not a
 * per-frame live adjustment.
 */
export function snapBoundsToPixelGrid(
  bounds: Bounds,
  { enabled, alwaysSnap }: PixelGridSnapOptions,
): Bounds {
  if (!enabled && !alwaysSnap) return bounds;
  return {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
  };
}

/**
 * Convenience wrapper that derives `alwaysSnap` from the node's type config
 * (`shouldAlwaysPixelSnap`) so callers only pass the user preference. Frames
 * and sections snap even when `enabled` is false.
 */
export function snapNodeBoundsToPixelGrid(
  bounds: Bounds,
  node: BaseNode,
  enabled: boolean,
): Bounds {
  return snapBoundsToPixelGrid(bounds, {
    enabled,
    alwaysSnap: shouldAlwaysPixelSnap(node),
  });
}
