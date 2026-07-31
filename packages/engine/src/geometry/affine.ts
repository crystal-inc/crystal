import type { BaseNode } from "../nodes";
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

export function nodeLocalAffine(node: BaseNode): Affine2D {
  const { x, y, width, height, rotation, flipHorizontal } =
    node.components.transform;
  const radians = (rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const flip = flipHorizontal ? -1 : 1;
  const center = { x: width / 2, y: height / 2 };
  const translateToCenter = translateAffine(x + center.x, y + center.y);
  const rotate = { a: cos, b: sin, c: -sin, d: cos, tx: 0, ty: 0 };
  const reflect = { a: flip, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  return concatAffine(
    concatAffine(concatAffine(translateToCenter, rotate), reflect),
    translateAffine(-center.x, -center.y),
  );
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
  if (Math.abs(determinant) < 1e-12) {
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
