import type { BaseNode, TransformComponent } from "../nodes";
import type { SceneGraphLike } from "../scene/SceneGraphLike";
import type { Point } from "./types";

export interface Affine2D {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly tx: number;
  readonly ty: number;
}

export const IDENTITY_AFFINE: Affine2D = Object.freeze({
  a: 1,
  b: 0,
  c: 0,
  d: 1,
  tx: 0,
  ty: 0,
});

const normalize = (value: number): number =>
  Math.abs(value) < 1e-12 ? 0 : value;

function translateAffine(tx: number, ty: number): Affine2D {
  return { ...IDENTITY_AFFINE, tx, ty };
}

function concatAffine(left: Affine2D, right: Affine2D): Affine2D {
  return {
    a: normalize(left.a * right.a + left.c * right.b),
    b: normalize(left.b * right.a + left.d * right.b),
    c: normalize(left.a * right.c + left.c * right.d),
    d: normalize(left.b * right.c + left.d * right.d),
    tx: normalize(left.a * right.tx + left.c * right.ty + left.tx),
    ty: normalize(left.b * right.tx + left.d * right.ty + left.ty),
  };
}

/**
 * Determinant magnitude at or below which a 2×2 is treated as singular. Shared
 * by `invertAffine`, which refuses to invert such a matrix, and by
 * `isPersistableSkew`, which refuses to let one into the model in the first
 * place — so the two cannot drift apart and leave a gap between what validates
 * and what inverts.
 *
 * Deliberately NOT the same 1e-12 as `normalize` above: that one snaps
 * near-zero coordinates, this one decides invertibility. Same magnitude today,
 * different questions.
 */
const SINGULAR_DETERMINANT_EPSILON = 1e-12;

/**
 * Exclusive bound on `|skew|`, in degrees.
 *
 * The 2×2 determinant of the matrix `transformAffine` builds is `±cos(skew)`,
 * so at `|skew| = 90°` the Y axis lands on the X axis: the parallelogram
 * collapses to a zero-area segment and the matrix stops being invertible.
 *
 * Bounding the field costs no expressiveness. `skew` and `skew + 180°` describe
 * the same matrix once `flipHorizontal` is toggled and `rotation` turned by
 * 180°, because the reflection negates the X column only and leaves the Y column
 * alone. Every invertible 2×2 therefore still has a representation with
 * `|skew| < 90°`.
 */
export const MAX_ABS_SKEW_DEG = 90;

/**
 * Whether a skew may be stored on a node, in degrees.
 *
 * TWO conditions, because the angle bound alone is not enough. `MAX_ABS_SKEW_DEG`
 * makes the encoding canonical (it rejects the duplicates and the exactly-zero
 * determinant), but `cos` approaches zero smoothly: a skew within ~5.7e-11° of
 * the bound is strictly inside it and still produces `|det| < 1e-12`, which
 * `invertAffine` refuses. So invertibility is checked where it actually lives —
 * on the determinant — instead of being inferred from the angle.
 *
 * The guarantee is therefore exact: anything this accepts can be inverted.
 */
export function isPersistableSkew(skewDeg: number): boolean {
  return (
    Math.abs(skewDeg) < MAX_ABS_SKEW_DEG &&
    Math.abs(Math.cos((skewDeg * Math.PI) / 180)) >= SINGULAR_DETERMINANT_EPSILON
  );
}

/**
 * The local matrix of a transform on its own — the primitive the rest of the
 * geometry layer is built on. It needs neither a node nor the graph, so a caller
 * that already holds raw values (box corners, bounds) does not have to fabricate
 * a stand-in node to get a matrix.
 *
 * Convention: the X axis is `(cos θ, sin θ)` and the Y axis is
 * `(cos(θ + 90° − skew), sin(θ + 90° − skew))` — both UNIT vectors, with
 * `90° − skew` between them.
 *
 * The Y column is expanded through the angle-difference identities rather than
 * evaluated at `θ + 90 − skew` directly. Both are the same mathematically, but
 * only the expanded form collapses to exactly `(-sin, cos)` when `skew` is
 * absent, because `cos 0` and `sin 0` are exactly 1 and 0. Evaluating the summed
 * angle instead re-rounds the result and shifts it by up to ~2e-15 on most
 * rotations — small, yet enough to make "adding the field changed nothing" a
 * claim that only holds to a tolerance. This way it holds bit-for-bit.
 *
 * `isPersistableSkew` is a precondition, enforced where transforms enter the
 * model rather than here; see it for why the boundary is fatal.
 */
export function transformAffine(t: TransformComponent): Affine2D {
  const { x, y, width, height, rotation, skew, flipHorizontal } = t;
  const radians = (rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const skewRadians = ((skew ?? 0) * Math.PI) / 180;
  const cosSkew = Math.cos(skewRadians);
  const sinSkew = Math.sin(skewRadians);
  const flip = flipHorizontal ? -1 : 1;
  const center = { x: width / 2, y: height / 2 };
  const translateToCenter = translateAffine(x + center.x, y + center.y);
  const rotateSkew = {
    a: cos,
    b: sin,
    c: -sin * cosSkew + cos * sinSkew,
    d: cos * cosSkew + sin * sinSkew,
    tx: 0,
    ty: 0,
  };
  const reflect = { a: flip, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  return concatAffine(
    concatAffine(concatAffine(translateToCenter, rotateSkew), reflect),
    translateAffine(-center.x, -center.y),
  );
}

export function nodeLocalAffine(node: BaseNode): Affine2D {
  return transformAffine(node.components.transform);
}

export function nodeWorldAffine(graph: SceneGraphLike, id: string): Affine2D {
  let current = graph.getNode(id);
  if (!current) return IDENTITY_AFFINE;

  const visited = new Set<string>();
  let world = IDENTITY_AFFINE;
  while (current) {
    if (visited.has(current.id)) {
      throw new Error(
        `nodeWorldAffine('${id}'): cycle detected at node '${current.id}'`,
      );
    }
    visited.add(current.id);
    world = concatAffine(nodeLocalAffine(current), world);
    current = current.parentId ? graph.getNode(current.parentId) : undefined;
  }
  return world;
}

export function mapAffinePoint(matrix: Affine2D, point: Point): Point {
  return {
    x: normalize(matrix.a * point.x + matrix.c * point.y + matrix.tx),
    y: normalize(matrix.b * point.x + matrix.d * point.y + matrix.ty),
  };
}

/** Map a direction or translation vector, intentionally ignoring translation. */
export function mapAffineVector(matrix: Affine2D, vector: Point): Point {
  return {
    x: normalize(matrix.a * vector.x + matrix.c * vector.y),
    y: normalize(matrix.b * vector.x + matrix.d * vector.y),
  };
}

/** Return the inverse of a non-singular affine transform. */
export function invertAffine(matrix: Affine2D): Affine2D {
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
  if (Math.abs(determinant) < SINGULAR_DETERMINANT_EPSILON) {
    throw new Error('invertAffine: matrix is singular');
  }
  const inverseA = matrix.d / determinant;
  const inverseB = -matrix.b / determinant;
  const inverseC = -matrix.c / determinant;
  const inverseD = matrix.a / determinant;
  return {
    a: normalize(inverseA),
    b: normalize(inverseB),
    c: normalize(inverseC),
    d: normalize(inverseD),
    tx: normalize(-(inverseA * matrix.tx + inverseC * matrix.ty)),
    ty: normalize(-(inverseB * matrix.tx + inverseD * matrix.ty)),
  };
}
