import type { Affine2D } from './affine';
import { mapAffinePoint, transformAffine } from './affine';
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
  return Number.isFinite(box.x) &&
    Number.isFinite(box.y) &&
    Number.isFinite(box.width) &&
    Number.isFinite(box.height) &&
    Number.isFinite(box.rotation) &&
    Number.isFinite(box.skew);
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
