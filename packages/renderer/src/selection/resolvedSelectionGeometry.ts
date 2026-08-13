import {
  boundsFromPoints,
  getEffectPadding,
  getNodeStrokeOutset,
  mapAffinePoint,
  transformComponentFromAffine,
  type AffineBox,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import type { ResolvedSceneTarget } from '@repo/engine/scene';

export type ResolvedTargetWorldCorners = readonly [Point, Point, Point, Point];

/** Canonical effective local box projected through the resolved target affine. */
export function resolvedTargetWorldCorners(
  target: ResolvedSceneTarget,
): ResolvedTargetWorldCorners {
  const { width, height } = target.node.components.transform;
  return [
    mapAffinePoint(target.worldAffine, { x: 0, y: 0 }),
    mapAffinePoint(target.worldAffine, { x: width, y: 0 }),
    mapAffinePoint(target.worldAffine, { x: width, y: height }),
    mapAffinePoint(target.worldAffine, { x: 0, y: height }),
  ];
}

/** Rotation-aware effective AABB used by broad-phase and precise body hits. */
export function resolvedTargetVisualBounds(
  target: ResolvedSceneTarget,
): Bounds {
  const bounds = boundsFromPoints(resolvedTargetWorldCorners(target));
  const pad = getNodeStrokeOutset(target.node) + getEffectPadding(target.node);
  return {
    x: bounds.x - pad,
    y: bounds.y - pad,
    width: bounds.width + pad * 2,
    height: bounds.height + pad * 2,
  };
}

export function resolvedTargetSelectionBox(
  target: ResolvedSceneTarget,
): { readonly box: AffineBox; readonly flipHorizontal: boolean } | null {
  const transform = transformComponentFromAffine(
    target.node.components.transform,
    target.worldAffine,
  );
  if (transform === null) return null;
  return {
    box: {
      x: transform.x,
      y: transform.y,
      width: transform.width,
      height: transform.height,
      rotation: transform.rotation,
      skew: transform.skew ?? 0,
    },
    flipHorizontal: transform.flipHorizontal ?? false,
  };
}
