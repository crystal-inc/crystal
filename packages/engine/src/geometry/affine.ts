import type { BaseNode } from "../nodes";
import type { SceneGraphLike } from "../scene/SceneGraphLike";
import type { Bounds, Point } from "./types";

export interface Affine2D {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

export const IDENTITY_AFFINE: Affine2D = {
  a: 1,
  b: 0,
  c: 0,
  d: 1,
  tx: 0,
  ty: 0,
};

const normalize = (value: number): number =>
  Math.abs(value) < 1e-12 ? 0 : value;

function translateAffine(tx: number, ty: number): Affine2D {
  return { ...IDENTITY_AFFINE, tx, ty };
}

export function concatAffine(left: Affine2D, right: Affine2D): Affine2D {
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
  const node = graph.getNode(id);
  if (!node) return IDENTITY_AFFINE;

  const ancestors = graph.getAncestors(id);
  let world = IDENTITY_AFFINE;
  for (let index = ancestors.length - 1; index >= 0; index -= 1) {
    world = concatAffine(world, nodeLocalAffine(ancestors[index]!));
  }
  return concatAffine(world, nodeLocalAffine(node));
}

export function mapAffinePoint(matrix: Affine2D, point: Point): Point {
  return {
    x: normalize(matrix.a * point.x + matrix.c * point.y + matrix.tx),
    y: normalize(matrix.b * point.x + matrix.d * point.y + matrix.ty),
  };
}

export function getNodeWorldAabb(graph: SceneGraphLike, id: string): Bounds {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0, width: 0, height: 0 };

  const { width, height } = node.components.transform;
  const matrix = nodeWorldAffine(graph, id);
  const corners = [
    mapAffinePoint(matrix, { x: 0, y: 0 }),
    mapAffinePoint(matrix, { x: width, y: 0 }),
    mapAffinePoint(matrix, { x: width, y: height }),
    mapAffinePoint(matrix, { x: 0, y: height }),
  ];
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return {
    x: normalize(minX),
    y: normalize(minY),
    width: normalize(maxX - minX),
    height: normalize(maxY - minY),
  };
}
