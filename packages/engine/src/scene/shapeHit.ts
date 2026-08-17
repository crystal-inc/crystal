/**
 * Point-against-shape for a NODE, one layer up from the pure contour maths in
 * `paths/hitGeometry.ts`.
 *
 * It lives under `scene/` rather than beside its geometry siblings in
 * `geometry/bounds.ts` because it reads the node's contour through
 * `nodeToSubPaths`, and `paths/` already depends on `geometry/`. Putting it
 * there would turn a one-way dependency into a cycle for the sake of adjacency.
 */

import { type Affine2D, invertAffine, mapAffinePoint } from '../geometry/affine';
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
 * THE contour the hit test measures for a node — or `null` where the node draws
 * none of its own and every caller falls back to the box rule it already had.
 *
 * This is the one gate. `nodeShapeDistance` answers "how far is the pointer
 * from this?" through it, and the hover outline draws exactly what it returns,
 * so the shape a click lands on and the shape the outline traces cannot be two
 * different shapes. Whoever asks a second question about "the shape of a node"
 * asks it here rather than writing a second list of which types have one.
 *
 * Three kinds of node answer `null`:
 *
 * - one whose geometry primitive is `'none'` — TEXT is a block that selects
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
 * `null` means the node draws no contour of its own and the caller must keep
 * whatever box rule it already had — see {@link nodeHitContour}, which owns
 * that judgement for this function and for the hover outline alike.
 *
 * The point is carried into the node's own space through `worldAffine`, so a
 * rotated, skewed or mirrored node is measured exactly rather than against an
 * approximation of where it sits. `worldAffine` maps the node's LOCAL box —
 * `[0, width] × [0, height]` — into world space; `nodeWorldAffine(graph, id)`
 * builds it for a node in a graph, and a resolved instance layer carries its
 * own.
 *
 * The measurement is taken in the node's local space rather than in world
 * space. Node transforms carry rotation, skew and mirroring but no scale, so
 * the two agree except under NESTED skews, where an axis genuinely stretches —
 * the same simplification `getNodeVisualBounds` already makes.
 *
 * A PER-SIDE stroke keeps its asymmetric reach. The stroke around a contour is
 * credited as one distance, because a contour has no named sides — a star's arm
 * is not a "top" — so the credit is the widest side's. That alone would make a
 * 20-unit top-only border grabbable 20 units BELOW the shape as well, so the
 * answer is floored by the distance to the contour's box widened PER SIDE, in
 * the node's own local space where "top" still means something.
 *
 * Both terms are lower bounds on the truth, so their maximum is EXACT where the
 * contour fills its own box — a rectangle, which is the only shape the product
 * lets you give a per-side border — and GENEROUS where it does not. A star
 * carrying a per-side weight is credited the widest side's reach anywhere
 * inside its box, notches included. That is the same approximation the
 * asymmetric band has always made, and it is bounded by the stroke's own width.
 * A uniform stroke is unaffected either way — its per-side box already contains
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

  let localPoint: Point;
  try {
    localPoint = mapAffinePoint(invertAffine(worldAffine), worldPoint);
  } catch {
    // A singular placement draws nothing anyone can point at.
    return Infinity;
  }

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

/** A local box, as `computeSubPathsBounds` reports one, widened or not. */
interface LocalBox {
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
