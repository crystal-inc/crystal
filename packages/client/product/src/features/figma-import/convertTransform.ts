import {
  decomposeAffine,
  isPersistableSkew,
  mapAffinePoint,
} from '@repo/engine/geometry';
import type {
  FigmaMatrix as Matrix,
  FigmaVector as Vector,
} from './parseFigFile';

// A `.fig` matrix holds float32 values, so rounding alone can tilt one axis
// against the other by about 1e-6 degrees on a layer nobody skewed. Constraints,
// snapping and auto layout ask whether skew is exactly 0, so that noise must not
// reach the node.
const MIN_SKEW_DEG = 1e-4;

export interface TransformResult {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  skew?: number;
  /**
   * Present (and `true`) only when Figma's matrix carries a mirror. Absent for
   * plain nodes so the common case round-trips as `{ x, y, width, height,
   * rotation }`. The engine has no `flipVertical` bit: a vertical flip is
   * carried as `flipHorizontal` + a 180° rotation (see `flipTransform`).
   */
  flipHorizontal?: boolean;
}

export function convertTransform(
  matrix: Matrix | undefined,
  size: Vector | undefined,
): TransformResult {
  const width = size?.x ?? 0;
  const height = size?.y ?? 0;
  if (!matrix) return { x: 0, y: 0, width, height, rotation: 0 };

  const affine = {
    a: matrix.m00,
    b: matrix.m10,
    c: matrix.m01,
    d: matrix.m11,
    tx: matrix.m02,
    ty: matrix.m12,
  };
  const { rotation, skew, scaleX } = decomposeAffine(affine);
  const roundedRotation = Math.round(rotation * 100) / 100;
  const center = mapAffinePoint(affine, { x: width / 2, y: height / 2 });

  return {
    x: center.x - width / 2,
    y: center.y - height / 2,
    width,
    height,
    rotation: roundedRotation === 0 ? 0 : roundedRotation,
    ...(Math.abs(skew) > MIN_SKEW_DEG && isPersistableSkew(skew)
      ? { skew }
      : {}),
    ...(scaleX < 0 ? { flipHorizontal: true } : {}),
  };
}
