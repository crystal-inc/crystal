/**
 * Point-against-shape for a NODE, one layer up from the pure contour maths in
 * `paths/hitGeometry.ts`.
 *
 * It lives under `scene/` rather than beside its geometry siblings in
 * `geometry/bounds.ts` because it reads the node's contour through
 * `nodeToSubPaths`, and `paths/` already depends on `geometry/`. Putting it
 * there would turn a one-way dependency into a cycle for the sake of adjacency.
 */

import {
  type Affine2D,
  invertAffine,
  mapAffinePoint,
} from '../geometry/affine';
import {
  getNodeStrokeOutset,
  getNodeStrokeOutsetPerSide,
} from '../geometry/bounds';
import type { Point } from '../geometry/types';
import { hasComponent } from '../nodes/guards';
import type { BaseNode, SubPath } from '../nodes/types';
import {
  computeSubPathsBounds,
  nodeToSubPaths,
  type PathBounds,
} from '../paths/geometry';
import { distanceToSubPaths } from '../paths/hitGeometry';

/** A node's contour together with the local box that encloses it. */
export interface NodeHitContour {
  /** The shape as drawn, in the node's LOCAL space. Never empty. */
  readonly subPaths: readonly SubPath[];
  /** That contour's local box, handle endpoints included. Always finite. */
  readonly bounds: PathBounds;
}

/**
 * THE contour the hit test measures for a node (or `null` where the node draws
 * none of its own and every caller falls back to the BOX rule) which is the
 * node's own `width × height` placed by its own affine, whoever is asking.
 *
 * This is the one gate. `nodeShapeDistance` answers "how far is the pointer
 * from this?" through it, and the hover outline draws exactly what it returns,
 * so the shape a click lands on and the shape the outline traces cannot be two
 * different shapes. Whoever asks a second question about "the shape of a node"
 * asks it here rather than writing a second list of which types have one.
 *
 * Three kinds of node answer `null`:
 *
 * - one whose geometry primitive is `'none'`: TEXT is a block that selects
 *   from anywhere in its box including the gaps between its letters, a GROUP is
 *   reached through its children, and a SLICE keeps its outline-only rule;
 * - an INSTANCE, which paints its resolved subtree and not its own frame, so
 *   its own contour would answer for a shape it does not draw. The layers
 *   inside it are asked here individually;
 * - a node whose contour came back empty or unmeasurable.
 */
export function nodeHitContour(node: BaseNode): NodeHitContour | null {
  if (hasComponent(node, 'instance')) return null;

  const subPaths = nodeToSubPaths(node);
  if (subPaths.length === 0) return null;

  // The guard here is over the contour's LOCAL box, before anything has been
  // placed. Its siblings guard different things and are not this one: the
  // renderer's `hoverContour.ts` checks the mapped WORLD vertices, because a
  // finite contour under a non-finite affine lands nowhere, and render-core's
  // `chrome_state/decode.rs` checks the bytes off the wire, because a decoder
  // trusts nothing it is handed.
  const bounds = computeSubPathsBounds(subPaths);
  if (
    !Number.isFinite(bounds.minX) ||
    !Number.isFinite(bounds.minY) ||
    !Number.isFinite(bounds.maxX) ||
    !Number.isFinite(bounds.maxY)
  ) {
    return null;
  }
  return { subPaths, bounds };
}

/**
 * How far a world point is from the shape a node DRAWS, rather than from the
 * box the node occupies. `0` means the point is ON the shape.
 *
 * A distance rather than a yes/no because pointing is forgiven a little: the
 * caller decides how much reach to allow, and the same number orders two
 * elements a pointer sits between so the nearer one can win. `Infinity` is
 * "farther than the caller asked to look" (see `maxDistance`) as well as
 * "unreachable".
 *
 * `null` means the node draws no contour of its own and the caller must fall
 * back to the box rule: {@link nodeBoxDistance}, for the hit test, and a
 * rectangle mapped by the same affine, for the hover outline. See
 * {@link nodeHitContour}, which owns that judgement for both alike.
 *
 * The point is carried into the node's own space through `worldAffine`, so a
 * rotated, skewed or mirrored node is measured exactly rather than against an
 * approximation of where it sits. `worldAffine` maps the node's LOCAL box
 * (`[0, width] × [0, height]`) into world space; `nodeWorldAffine(graph, id)`
 * builds it for a node in a graph, and a resolved instance layer carries its
 * own.
 *
 * The measurement is taken in the node's local space rather than in world
 * space. Node transforms carry rotation, skew and mirroring but no scale, so
 * the two agree except under NESTED skews, where an axis genuinely stretches:
 * the same simplification `getNodeVisualBounds` already makes.
 *
 * A PER-SIDE stroke keeps its asymmetric reach. The stroke around a contour is
 * credited as one distance, because a contour has no named sides (a star's arm
 * is not a "top") so the credit is the widest side's. That alone would make a
 * 20-unit top-only border grabbable 20 units BELOW the shape as well, so the
 * answer is floored by the distance to the contour's box widened PER SIDE, in
 * the node's own local space where "top" still means something.
 *
 * Both terms are lower bounds on the truth, so their maximum is EXACT where the
 * contour fills its own box (a rectangle, which is the only shape the product
 * lets you give a per-side border) and GENEROUS where it does not. A star
 * carrying a per-side weight is credited the widest side's reach anywhere
 * inside its box, notches included. That is the same approximation the
 * asymmetric band has always made, and it is bounded by the stroke's own width.
 * A uniform stroke is unaffected either way: its per-side box already contains
 * everything within its own reach, so the floor is never the binding term.
 */
export function nodeShapeDistance(
  node: BaseNode,
  worldAffine: Affine2D,
  worldPoint: Point,
  maxDistance = Infinity,
): number | null {
  const contour = nodeHitContour(node);
  if (contour === null) return null;
  const { subPaths, bounds: local } = contour;

  const perSide = getNodeStrokeOutsetPerSide(node);
  const reach = {
    minX: local.minX - perSide.left,
    minY: local.minY - perSide.top,
    maxX: local.maxX + perSide.right,
    maxY: local.maxY + perSide.bottom,
  };

  // A singular placement draws nothing anyone can point at.
  const localPoint = toLocalPoint(worldAffine, worldPoint);
  if (localPoint === null) return Infinity;

  // The floor is also the CHEAP REJECT, and it is deliberately the same
  // quantity the answer is built from rather than a second measurement of the
  // shape's world box. Two routes to "how far is this box" agree only to within
  // the last few ulps, and a caller that measures a distance and then probes at
  // exactly that distance stands on the knife-edge every time: the same node,
  // asked twice, must not answer 3.9999999999999925 and then refuse a ceiling
  // of 3.9999999999999925.
  const floor = distanceToLocalBox(localPoint, reach);
  if (floor > maxDistance) return Infinity;

  const fillRule = hasComponent(node, 'path')
    ? node.components.path.fillRule
    : 'nonzero';

  return Math.max(
    distanceToSubPaths(
      subPaths,
      localPoint,
      fillRule,
      getNodeStrokeOutset(node),
      maxDistance,
    ),
    floor,
  );
}

/**
 * Whether `worldPoint` survives the hard clip made by `node`'s fill contour.
 * The edge is included at the precision of the world-to-local conversion.
 *
 * A clip follows the shape the node paints, including rounded and smoothed
 * corners, but never inherits the node's stroke or the caller's grab
 * tolerance. Nodes without a contour keep the legacy local border-box clip.
 */
export function nodeClipContainsPoint(
  node: BaseNode,
  worldAffine: Affine2D,
  worldPoint: Point,
): boolean {
  const localPoint = toLocalPoint(worldAffine, worldPoint);
  if (localPoint === null) return false;

  const contour = nodeHitContour(node);
  let distance: number;
  if (contour === null) {
    const { width, height } = node.components.transform;
    distance = distanceToLocalBox(localPoint, {
      minX: 0,
      minY: 0,
      maxX: width,
      maxY: height,
    });
  } else {
    const fillRule = hasComponent(node, 'path')
      ? node.components.path.fillRule
      : 'nonzero';
    distance = distanceToSubPaths(contour.subPaths, localPoint, fillRule);
  }
  if (distance === 0) return true;
  if (!Number.isFinite(distance)) return false;

  // Inverting a composed transform can put a boundary point a few floating
  // point units outside. Use the coordinate scale of that conversion.
  const scale = Math.max(
    1,
    Math.abs(worldPoint.x),
    Math.abs(worldPoint.y),
    Math.abs(worldAffine.tx),
    Math.abs(worldAffine.ty),
    Math.abs(localPoint.x),
    Math.abs(localPoint.y),
  );
  return distance <= 8 * Number.EPSILON * scale;
}

/**
 * How far a world point is from the BOX a node occupies: the rule for a node
 * that draws no contour of its own, and the twin of {@link nodeShapeDistance}
 * for everything {@link nodeHitContour} answers `null` about. `0` means the
 * point is ON the box.
 *
 * The box is the one the node is DRAWN in. It is measured in the node's OWN
 * space, so the node's `width × height` is carried by its complete affine
 * (rotation, skew, mirroring and every ancestor's contribution included) rather
 * than by a projection of where its origin lands. An axis-aligned world
 * rectangle cannot express a turned block AT ALL: it can report the size and the
 * projected origin and nothing else, which is why this takes an affine and not
 * a `Bounds`. That difference is the whole of it: a 200 × 40 block turned 45°
 * is drawn as a diamond twice as tall as the upright rectangle its origin and
 * size describe, and shares only a sliver with it.
 *
 * A visible stroke's outward reach is credited PER SIDE, in the local space
 * where "top" still means something: the same widening `getNodeVisualBounds`
 * applies, and the same one {@link nodeShapeDistance} floors its answer with.
 *
 * `Infinity` for a singular placement, which draws nothing anyone can point at.
 */
export function nodeBoxDistance(
  node: BaseNode,
  worldAffine: Affine2D,
  worldPoint: Point,
): number {
  return distanceToPlacedBox(worldAffine, localHitBox(node), worldPoint);
}

/**
 * How far a world point is from a rectangle given in the space `worldAffine`
 * maps FROM: `0` anywhere inside it, edges included.
 *
 * The bare measurement under {@link nodeBoxDistance}, exported for callers
 * that need a placed rectangle which belongs to no node and therefore has no
 * stroke to credit.
 *
 * `Infinity` for a singular placement.
 */
export function distanceToPlacedBox(
  worldAffine: Affine2D,
  box: LocalBox,
  worldPoint: Point,
): number {
  const localPoint = toLocalPoint(worldAffine, worldPoint);
  if (localPoint === null) return Infinity;
  return distanceToLocalBox(localPoint, box);
}

/**
 * Whether a world point lies on the BAND along the outline of that same box:
 * within `tolerance` of the border on either side of it, and click-through
 * everywhere inside. A slice's rule, and the reason a slice answers `0` or
 * `Infinity` and nothing between.
 *
 * Measured in the node's own space for the reason {@link nodeBoxDistance} is, so
 * the band follows the outline the slice is DRAWN with rather than tracing an
 * upright rectangle somewhere beside it.
 *
 * `tolerance` is a WORLD distance and the band is a local one, so each axis
 * converts it through that axis's own length. Those lengths are 1 for any chain
 * of rotations, mirrors and single skews (they stop being 1 only when skews
 * nest, which genuinely stretches an axis) so the conversion is identity in
 * every case a slice can currently be in (it is `rootOnly`), and correct if that
 * ever stops being true.
 */
export function onNodeOutlineBand(
  node: BaseNode,
  worldAffine: Affine2D,
  worldPoint: Point,
  tolerance: number,
): boolean {
  const localPoint = toLocalPoint(worldAffine, worldPoint);
  if (localPoint === null) return false;

  const scaleX = Math.hypot(worldAffine.a, worldAffine.b);
  const scaleY = Math.hypot(worldAffine.c, worldAffine.d);
  if (scaleX === 0 || scaleY === 0) return false;
  const toleranceX = tolerance / scaleX;
  const toleranceY = tolerance / scaleY;

  const box = localHitBox(node);
  const inOuter =
    localPoint.x >= box.minX - toleranceX &&
    localPoint.x <= box.maxX + toleranceX &&
    localPoint.y >= box.minY - toleranceY &&
    localPoint.y <= box.maxY + toleranceY;
  if (!inOuter) return false;
  const inInterior =
    localPoint.x > box.minX + toleranceX &&
    localPoint.x < box.maxX - toleranceX &&
    localPoint.y > box.minY + toleranceY &&
    localPoint.y < box.maxY - toleranceY;
  return !inInterior;
}

/**
 * The node's box as the hit test measures it, in the node's LOCAL space:
 * `[0, width] × [0, height]` widened per side by whatever a visible stroke
 * paints outside it. Written once so the box rule and the outline band cannot
 * come to describe two different rectangles.
 */
function localHitBox(node: BaseNode): LocalBox {
  const { width, height } = node.components.transform;
  const perSide = getNodeStrokeOutsetPerSide(node);
  return {
    minX: -perSide.left,
    minY: -perSide.top,
    maxX: width + perSide.right,
    maxY: height + perSide.bottom,
  };
}

/** The point in the node's own space, or `null` for a singular placement. */
function toLocalPoint(worldAffine: Affine2D, worldPoint: Point): Point | null {
  try {
    return mapAffinePoint(invertAffine(worldAffine), worldPoint);
  } catch {
    return null;
  }
}

/** A local box, as `computeSubPathsBounds` reports one, widened or not. */
export interface LocalBox {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/**
 * The same arithmetic as `geometry/bounds.ts`'s `distanceToBounds`, on the
 * min/max box `computeSubPathsBounds` reports rather than on a `Bounds`. Kept
 * apart rather than adapted: three lines of arithmetic are cheaper to read
 * twice than a per-call conversion between two spellings of a rectangle.
 */
function distanceToLocalBox(point: Point, box: LocalBox): number {
  const dx = Math.max(box.minX - point.x, 0, point.x - box.maxX);
  const dy = Math.max(box.minY - point.y, 0, point.y - box.maxY);
  return Math.hypot(dx, dy);
}
