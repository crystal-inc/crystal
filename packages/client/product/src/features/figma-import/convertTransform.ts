import type {
  FigmaMatrix as Matrix,
  FigmaVector as Vector,
} from './parseFigFile';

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
  // has UNIT columns (scale lives in `size`), but the two are NOT necessarily
  // perpendicular: the source format's axis vectors are documented as unit and
  // free to shear (spec §2, citing the producer's own docs). The determinant is
  // therefore ±cos(shear), not ±1 — its SIGN is what discriminates, and the sign
  // survives shear because |shear| < 90° keeps cos positive, so it goes negative
  // exactly when a flip is baked in.
  const det = matrix ? matrix.m00 * matrix.m11 - matrix.m01 * matrix.m10 : 1;
  const mirrored = det < 0;

  // Rotation. render-core builds the node-local matrix's linear part as
  // `R(rotation) · K(skew) · F(flipH)` where `F` is `scale(-1, 1)` (the full
  // factorisation is written out once, in render-core `render/transform.rs`'s
  // module header). THIS IMPORTER RECOVERS ONLY `R` AND `F` — it has no `skew`
  // to write into, so a sheared source node imports as a plain rotated rectangle
  // with its shear silently squared off:
  //  - no mirror  → the X column IS R(θ)'s: m00 = cos θ, m10 = sin θ  → θ = atan2(m10, m00).
  //                 Shear moves the Y column only, so this angle stays correct
  //                 and the shear alone is lost.
  //  - mirror     → `F` negates the X column, so the source's own angle is
  //                 atan2(-m10, -m00). The branch below instead reads it off the
  //                 Y column (unsheared: m11 = cos φ, m10 = -sin φ  → φ =
  //                 atan2(-m10, m11)), which is the SAME value only while the
  //                 shear is 0. With shear a mirrored node therefore imports at a
  //                 WRONG ANGLE as well, not merely unsheared.
  //                 Reading φ (not θ) is still what makes a mirrored node import
  //                 as flipHorizontal + an angle rather than a bare 180°-off
  //                 rotation (the old behaviour).
  // Recovering the shear is one substitution, not a rewrite: engine
  // `geometry/affine.ts`'s `decomposeAffine` solves exactly this system, mirror
  // branch included, and returns `{rotation, skew}`. The cost is an export from
  // `@repo/engine/geometry` (that function is engine-internal today), a `skew`
  // field on `TransformResult` — `convertNode` spreads this result straight into
  // `createNode`, so it would flow through — and one confirmation: our model reads
  // `width`/`height` as the parallelogram's SIDE LENGTHS, and spec §4.2 measured
  // that convention in the source app's panel, but the `.fig` `size` field itself
  // is UNVERIFIED here. The x/y below needs no change either way: it maps the
  // local CENTRE through the whole matrix, which is exact under shear too.
  const rotationRad = matrix
    ? mirrored
      ? Math.atan2(-matrix.m10, matrix.m11)
      : Math.atan2(matrix.m10, matrix.m00)
    : 0;
  const roundedRotation = Math.round(rotationRad * (180 / Math.PI) * 100) / 100;
  // Keep the authored matrix angle intact here. `convertNode` passes this into
  // `createNode`, whose engine-owned write boundary applies the one canonical
  // rotation representation for every authoring route. Collapse JavaScript's
  // signed zero without choosing a separate turn representation.
  const rotation = roundedRotation === 0 ? 0 : roundedRotation;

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
    const cx =
      matrix.m00 * (width / 2) + matrix.m01 * (height / 2) + matrix.m02;
    const cy =
      matrix.m10 * (width / 2) + matrix.m11 * (height / 2) + matrix.m12;
    x = cx - width / 2;
    y = cy - height / 2;
  }

  return {
    x,
    y,
    width,
    height,
    rotation,
    ...(mirrored ? { flipHorizontal: true } : {}),
  };
}
