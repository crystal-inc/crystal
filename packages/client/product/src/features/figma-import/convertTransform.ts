import type { FigmaMatrix as Matrix, FigmaVector as Vector } from './parseFigFile';

export interface TransformResult {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  /**
   * Present (and `true`) only when Figma's matrix carries a mirror. Absent for
   * plain nodes so the common case round-trips as `{ x, y, width, height,
   * rotation }`. The engine has no `flipVertical` bit — a vertical flip is
   * carried as `flipHorizontal` + a 180° rotation (see `flipTransform`).
   */
  flipHorizontal?: boolean;
}

export function convertTransform(
  matrix: Matrix | undefined,
  size: Vector | undefined,
): TransformResult {
  if (!matrix && !size) {
    return { x: 0, y: 0, width: 0, height: 0, rotation: 0 };
  }

  const width = size?.x ?? 0;
  const height = size?.y ?? 0;

  // Mirror detection. The linear part | m00 m01 ; m10 m11 | of a .fig transform
  // is orthonormal (scale lives in `size`), so its determinant is +1 for a pure
  // rotation and −1 once a flip is baked in.
  const det = matrix ? matrix.m00 * matrix.m11 - matrix.m01 * matrix.m10 : 1;
  const mirrored = det < 0;

  // Rotation. render-core builds the node-local matrix's linear part as
  // `R(rotation) · K(skew) · F(flipH)` where `F` is `scale(-1, 1)` (the full
  // factorisation is written out once, in render-core `render/transform.rs`'s
  // module header). This importer only ever sees `K = I`: the source matrix's
  // linear part is orthonormal, so it carries no shear to recover — which is
  // what makes the two cases below the complete set here:
  //  - no mirror  → linear part is R(θ) with m00 = cos θ, m10 = sin θ  → θ = atan2(m10, m00).
  //  - mirror     → linear part is R(φ) · reflectX = | -cos φ -sin φ ; -sin φ cos φ |,
  //                 so m11 = cos φ, m10 = -sin φ  → φ = atan2(-m10, m11).
  // Recovering φ (not θ) is what lets a mirrored node import as flipHorizontal +
  // the correct angle instead of a bare 180°-off rotation (the old behaviour).
  const rotationRad = matrix
    ? mirrored
      ? Math.atan2(-matrix.m10, matrix.m11)
      : Math.atan2(matrix.m10, matrix.m00)
    : 0;
  let rotation = Math.round(rotationRad * (180 / Math.PI) * 100) / 100;
  // Normalize the mirror branch into [0, 360) — the same canonical form
  // `flipTransform` produces — so an imported flip is indistinguishable from a
  // user-created one (and avoids -0 / -180 atan2 sign artifacts). The non-mirror
  // branch keeps its raw (-180, 180] range to preserve existing rotation output.
  if (mirrored) rotation = ((rotation % 360) + 360) % 360;

  // Figma's matrix maps the node's LOCAL origin (top-left corner) to (m02, m12).
  // The engine instead positions the node by its CENTER ((x+w/2, y+h/2)) and
  // rotates around that center (see renderer applyTransform). For an unrotated
  // node the two agree (x = m02), but under rotation the mapped origin is no
  // longer the visual top-left — so derive x/y from where the LOCAL CENTER maps,
  // then back out the half-extent. This keeps rotated instances (e.g. an arrow
  // flipped 180° to point the other way) both correctly placed AND oriented.
  let x = matrix?.m02 ?? 0;
  let y = matrix?.m12 ?? 0;
  if (matrix) {
    const cx = matrix.m00 * (width / 2) + matrix.m01 * (height / 2) + matrix.m02;
    const cy = matrix.m10 * (width / 2) + matrix.m11 * (height / 2) + matrix.m12;
    x = cx - width / 2;
    y = cy - height / 2;
  }

  return { x, y, width, height, rotation, ...(mirrored ? { flipHorizontal: true } : {}) };
}
