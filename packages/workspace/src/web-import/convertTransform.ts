import type { WebImportLayerNode } from '@repo/api-contracts';

export interface TransformResult {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

/**
 * Convert a captured layer rect into the engine transform init.
 *
 * The capture pipeline already emits parent-relative top-left coordinates, so
 * x/y/width/height pass through unchanged. The web-import format carries no
 * rotation (CSS transforms aren't captured in v1), so rotation is always 0.
 */
export function convertTransform(
  rect: WebImportLayerNode['rect'],
): TransformResult {
  return {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    rotation: 0,
  };
}
