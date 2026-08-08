import type { Bounds, Point } from './types';
import { getWorldTransform } from './worldTransform';
import { mapAffinePoint, nodeLocalAffine, transformAffine } from './affine';
import type { SceneGraphLike } from "../scene/SceneGraphLike";

/**
 * Axis-aligned bounding box enclosing a set of points. Empty input yields a
 * zero-size box at the origin — callers that pass corner sets always supply
 * at least one point, so the guard only protects degenerate callers.
 */
export function boundsFromPoints(points: readonly Point[]): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  if (minX === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Transform-aware AABB for one box. This is the reusable primitive for
 * consumers that need the bounds of the same transform the canvas and SVG
 * serializers emit. A sheared box is a parallelogram, so this is its enclosing
 * axis-aligned rectangle, not the box itself.
 *
 * `skew` is REQUIRED for the reason given on {@link getRotatedCornersWorld}. */
export function boundsForTransformedBox(
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number,
  skew: number,
): Bounds {
  return boundsFromPoints(getRotatedCornersWorld(x, y, width, height, rotation, skew));
}

/**
 * Exact axis-aligned bounds of `id` in `ancestorId`'s LOCAL coordinate space.
 * The ancestor's own transform is intentionally excluded. Every intermediate
 * local matrix comes from `transformAffine`, the single source of truth, so
 * nested rotations / shears / flips move descendant translations exactly as
 * SVG nested groups do — and exactly as the renderer draws them.
 */
export function getNodeBoundsRelativeToAncestor(
  graph: SceneGraphLike,
  id: string,
  ancestorId: string,
): Bounds {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0, width: 0, height: 0 };
  const t = node.components.transform;
  let points: Point[] = [
    { x: 0, y: 0 },
    { x: t.width, y: 0 },
    { x: t.width, y: t.height },
    { x: 0, y: t.height },
  ];
  let current = node;
  while (current.id !== ancestorId) {
    const local = nodeLocalAffine(current);
    points = points.map((point) => mapAffinePoint(local, point));
    if (current.parentId === null) break;
    const parent = graph.getNode(current.parentId);
    if (!parent) break;
    current = parent;
  }
  return boundsFromPoints(points);
}

/**
 * World-space AABB enclosing every node in `ids`.
 *
 * Orientation comes ENTIRELY from the world transform — `rotation` and `skew`
 * both. Pairing the world rotation with the node's LOCAL skew (what this did
 * before) describes a shape that exists in no coordinate space once an ancestor
 * is rotated or skewed: the two angles would be measured against different
 * axes. `width`/`height` stay local because that is what the world transform's
 * origin is expressed against.
 */
export function computeCombinedBounds(
  graph: SceneGraphLike,
  ids: Set<string>,
): Bounds {
  const points: Point[] = [];

  for (const id of ids) {
    const node = graph.getNode(id);
    if (!node) continue;
    const world = getWorldTransform(graph, id);
    const { width, height } = node.components.transform;
    const bounds = boundsForTransformedBox(world.x, world.y, width, height, world.rotation, world.skew);
    points.push(
      { x: bounds.x, y: bounds.y },
      { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    );
  }

  return boundsFromPoints(points);
}

/**
 * The four corners of a box in world space, in the order top-left, top-right,
 * bottom-right, bottom-left of the box's own local frame.
 *
 * The matrix comes from `transformAffine`, the single source of truth — no
 * trigonometry is done here, so the corners cannot drift from what the renderer
 * draws. Under a non-zero skew the result is a parallelogram, which is why the
 * corner order is defined in local terms rather than by compass direction.
 *
 * `skewDeg` HAS NO DEFAULT, deliberately. Every caller holds a world transform
 * that carries a skew, and omitting it does not fail loudly: it returns the
 * corners of a DIFFERENT, unsheared shape, so a skewed node would get a
 * parallelogram AABB with rectangular selection chrome and no error anywhere.
 * A default parameter is exactly what hides that from the compiler; without one
 * the arity check makes every future call site state its choice. The absence of
 * the default is pinned by `__tests__/geometry/transform.types.test.ts`, which
 * asserts the arity the compiler would enforce — the one half of the canonical-
 * transform rule the lint guard cannot express.
 */
export function getRotatedCornersWorld(
  wx: number,
  wy: number,
  w: number,
  h: number,
  rotationDeg: number,
  skewDeg: number,
): Point[] {
  const matrix = transformAffine({
    x: wx,
    y: wy,
    width: w,
    height: h,
    rotation: rotationDeg,
    skew: skewDeg,
  });
  return [
    mapAffinePoint(matrix, { x: 0, y: 0 }),
    mapAffinePoint(matrix, { x: w, y: 0 }),
    mapAffinePoint(matrix, { x: w, y: h }),
    mapAffinePoint(matrix, { x: 0, y: h }),
  ];
}

