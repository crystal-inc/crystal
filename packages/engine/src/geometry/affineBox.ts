import type { Affine2D } from './affine';
import {
  decomposeAffine,
  isFiniteAffine,
  mapAffinePoint,
  transformAffine,
} from './affine';
import type { TransformComponent } from '../nodes/types';
import type { Point } from './types';

/** A rectangular local frame positioned in world space with an affine orientation. */
export interface AffineBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly skew: number;
}

/** Whether every scalar needed to publish or transform an affine box is finite. */
export function isFiniteAffineBox(box: AffineBox): boolean {
  return (
    Number.isFinite(box.x) &&
    Number.isFinite(box.y) &&
    Number.isFinite(box.width) &&
    Number.isFinite(box.height) &&
    Number.isFinite(box.rotation) &&
    Number.isFinite(box.skew)
  );
}

/** The canonical local-to-world transform for an affine box. */
export function affineBoxTransform(box: AffineBox): Affine2D {
  return transformAffine({ ...box, flipHorizontal: false });
}

/** The world-space image of an affine box's local centre. */
export function affineBoxCenter(box: AffineBox): Point {
  return mapAffinePoint(affineBoxTransform(box), {
    x: box.width / 2,
    y: box.height / 2,
  });
}

/**
 * Reconstruct the transform component whose local box has `composed` as its
 * affine placement.
 *
 * The model stores no scale fields. Any axis scale in `composed` is therefore
 * absorbed into the source box dimensions, while a mirrored X axis is carried
 * by `flipHorizontal`. Position is recovered from the source box centre because
 * rotation and skew are both defined about that point.
 */
export function transformComponentFromAffine(
  source: TransformComponent,
  composed: Affine2D,
): TransformComponent | null {
  if (!isFiniteAffine(composed)) return null;

  const { rotation, skew, scaleX, scaleY } = decomposeAffine(composed);
  const width = source.width * Math.abs(scaleX);
  const height = source.height * scaleY;
  const centre = mapAffinePoint(composed, {
    x: source.width / 2,
    y: source.height / 2,
  });
  const result: TransformComponent = {
    x: centre.x - width / 2,
    y: centre.y - height / 2,
    width,
    height,
    rotation,
    skew,
    flipHorizontal: scaleX < 0,
  };
  return Object.values(result).every(
    (value) => typeof value === 'boolean' || Number.isFinite(value),
  )
    ? result
    : null;
}
