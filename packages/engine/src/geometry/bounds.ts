import type { AffineBoxEnvelope } from './affine';
import type { Bounds, Point } from './types';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { SideValues } from '@repo/shared';
import { getWorldTransform } from './worldTransform';
import { getNodeWorldCornerBounds } from './worldCorners';
import { strokeOutwardExtents } from './borderGeometry';
import { isProgramEffect } from '@repo/paint';
import { hasComponent, type BaseNode } from '../nodes';

/**
 * Default overlap ratio used to decide whether an element "fits" inside a
 * container: used by both drop-target detection (frame drag-over) and
 * section sibling absorption. The same predicate (`overlapsFrame`) is called
 * with this constant so the geometric criterion is uniform across gestures.
 */
export const DROP_OVERLAP_THRESHOLD = 0.55;

export function overlapsFrame(
  item: Bounds,
  frame: Bounds,
  threshold: number,
): boolean {
  const denomX = Math.min(item.width, frame.width);
  const denomY = Math.min(item.height, frame.height);
  if (denomX <= 0 || denomY <= 0) return false;

  const overlapX =
    Math.min(item.x + item.width, frame.x + frame.width) -
    Math.max(item.x, frame.x);
  const overlapY =
    Math.min(item.y + item.height, frame.y + frame.height) -
    Math.max(item.y, frame.y);
  return overlapX / denomX >= threshold && overlapY / denomY >= threshold;
}

/**
 * How far a point is from an axis-aligned box: `0` anywhere inside it, EDGES
 * INCLUDED. Closed on every side, because a box used as a hit region is
 * something the user is aiming at: refusing the exact edge would make the last
 * pixel of a target unreachable.
 *
 * It is the STRAIGHT-LINE distance, not the larger of the two axes. A pointer
 * off a corner is exactly as far away as it looks, so the reach a caller
 * forgives is one distance everywhere around the box rather than a rectangle
 * that grants half again as much diagonally.
 */
export function distanceToBounds(bounds: Bounds, point: Point): number {
  const dx = Math.max(
    bounds.x - point.x,
    0,
    point.x - (bounds.x + bounds.width),
  );
  const dy = Math.max(
    bounds.y - point.y,
    0,
    point.y - (bounds.y + bounds.height),
  );
  return Math.hypot(dx, dy);
}

export function getIntersectionArea(a: Bounds, b: Bounds): number {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  return x2 > x && y2 > y ? (x2 - x) * (y2 - y) : 0;
}

/** Positive-area overlap with a convex quad in world space, including skew/reflection.
 * Separating axes reject the empty corners of the quad's surrounding AABB. */
export function boundsOverlapQuad(
  bounds: Bounds,
  corners: readonly [Point, Point, Point, Point],
): boolean {
  return testBoundsQuad(bounds, corners, false);
}

/** Closed box intersection, including an edge, segment, or point box. */
export function boundsIntersectQuad(
  bounds: Bounds,
  corners: readonly [Point, Point, Point, Point],
): boolean {
  return testBoundsQuad(bounds, corners, true);
}

function testBoundsQuad(
  bounds: Bounds,
  corners: readonly [Point, Point, Point, Point],
  includeBoundary: boolean,
): boolean {
  if (
    bounds.width < 0 ||
    bounds.height < 0 ||
    (!includeBoundary && (bounds.width === 0 || bounds.height === 0))
  )
    return false;
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  const separated = (axisX: number, axisY: number): boolean => {
    const radius =
      (Math.abs(axisX) * bounds.width) / 2 +
      (Math.abs(axisY) * bounds.height) / 2;
    let min = Infinity;
    let max = -Infinity;
    for (const corner of corners) {
      const projection =
        (corner.x - centerX) * axisX + (corner.y - centerY) * axisY;
      min = Math.min(min, projection);
      max = Math.max(max, projection);
    }
    return includeBoundary
      ? min > radius || max < -radius
      : min >= max || min >= radius || max <= -radius;
  };
  if (separated(1, 0) || separated(0, 1)) return false;
  for (let i = 0; i < corners.length; i++) {
    const start = corners[i]!;
    const end = corners[(i + 1) % corners.length]!;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if ((dx !== 0 || dy !== 0) && separated(-dy, dx)) return false;
  }
  return true;
}
/**
 * Returns true when `marquee` overlaps the rectangular outline of `nodeBounds`,
 * i.e. either crosses any edge or fully encloses it. Returns false when
 * `marquee` lies strictly inside the interior (touches no edge). Use this for
 * outline-only selection semantics like slice nodes.
 */
export function marqueeOverlapsOutline(
  nodeBounds: Bounds,
  marqueeBounds: Bounds,
): boolean {
  if (getIntersectionArea(nodeBounds, marqueeBounds) <= 0) return false;
  const containedInInterior =
    marqueeBounds.x > nodeBounds.x &&
    marqueeBounds.x + marqueeBounds.width < nodeBounds.x + nodeBounds.width &&
    marqueeBounds.y > nodeBounds.y &&
    marqueeBounds.y + marqueeBounds.height < nodeBounds.y + nodeBounds.height;
  return !containedInInterior;
}

export function getNodeWorldBounds(graph: SceneGraphLike, id: string): Bounds {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0, width: 0, height: 0 };
  const { x, y } = getWorldTransform(graph, id);
  return {
    x,
    y,
    width: node.components.transform.width,
    height: node.components.transform.height,
  };
}

/**
 * How far a node's strokes extend OUTSIDE its transform box, PER SIDE (world
 * units). For each visible stroke the outward reach is `inside → 0`,
 * `center → w/2`, `outside → w` on each edge (`strokeOutwardExtents`, the SAME
 * outward inset the rendered border contour uses); the result is the max per
 * side across all visible strokes. A per-side stroke keeps its asymmetric reach
 * (top ≠ right ≠ …) so selection bounds match the painted border rather than
 * over-extending by the widest side. 0 on every side when there are no strokes.
 */
export function getNodeStrokeOutsetPerSide(node: BaseNode): SideValues<number> {
  const acc = { top: 0, right: 0, bottom: 0, left: 0 };
  if (!hasComponent(node, 'strokes')) return acc;
  for (const stroke of node.components.strokes.strokes) {
    if (!stroke.visible) continue;
    const ext = strokeOutwardExtents(stroke.weight, stroke.position);
    acc.top = Math.max(acc.top, ext.top);
    acc.right = Math.max(acc.right, ext.right);
    acc.bottom = Math.max(acc.bottom, ext.bottom);
    acc.left = Math.max(acc.left, ext.left);
  }
  return acc;
}

/**
 * The maximum number of world-units a node's strokes extend OUTSIDE its
 * transform bounding box: the scalar reduction of {@link getNodeStrokeOutsetPerSide}
 * (the widest side). Consumers that widen something UNIFORMLY read this: the
 * spatial index, snapping, and the stroke `nodeShapeDistance` credits around a
 * contour (a contour has no named sides, so there is no per-side answer to give
 * it). Consumers that widen a BOX read the per-side version instead, so a
 * per-side border isn't over-extended: selection bounds do, and
 * `nodeShapeDistance` also floors its answer at the per-side box for the same
 * reason. Returns the max across all visible strokes. 0 if no strokes.
 */
export function getNodeStrokeOutset(node: BaseNode): number {
  if (!hasComponent(node, 'strokes')) return 0;
  const e = getNodeStrokeOutsetPerSide(node);
  return Math.max(e.top, e.right, e.bottom, e.left);
}

/**
 * World-space bounds extended by stroke outset. Use for hit-testing,
 * drag-target detection, marquee, and anywhere the user-visible shape
 * matters more than the geometry bounds.
 */
export function getNodeVisualBounds(graph: SceneGraphLike, id: string): Bounds {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0, width: 0, height: 0 };
  const t = node.components.transform;
  const { x, y } = getWorldTransform(graph, id);
  const o = getNodeStrokeOutsetPerSide(node);
  return {
    x: x - o.left,
    y: y - o.top,
    width: t.width + o.left + o.right,
    height: t.height + o.top + o.bottom,
  };
}

/**
 * Maximum number of world-units a node's visible effects extend OUTSIDE its
 * geometry box. For each visible effect, the reach is
 * `radius + (spread ?? 0) + max(|offset.x|, |offset.y|)`: the blur radius and
 * spread grow the painted region symmetrically, and the offset shifts the
 * shadow further in one direction. Returns the max across all visible effects,
 * 0 if none. Padding is applied uniformly on all sides (a conservative AABB
 * inflation), so a directional drop shadow still stays inside the box.
 */
export function getEffectPadding(node: BaseNode): number {
  if (!hasComponent(node, 'effects')) return 0;
  let max = 0;
  for (const effect of node.components.effects.effects) {
    // A program effect declares no built-in reach; it adds no padding yet.
    if (!effect.visible || isProgramEffect(effect)) continue;
    const offset = effect.offset;
    const offsetReach = offset
      ? Math.max(Math.abs(offset.x), Math.abs(offset.y))
      : 0;
    const reach = effect.radius + (effect.spread ?? 0) + offsetReach;
    if (reach > max) max = reach;
  }
  return max;
}

/**
 * Rotation-aware world-space AABB for a node, expanded by stroke outset and
 * effect padding. Unlike `getNodeVisualBounds` (which returns the unrotated
 * box), this maps the node's local corners through the complete ancestor affine
 * before taking the axis-aligned min/max. Mapping directly matters under nested
 * skews: decomposing that affine and rebuilding it without the reported axis
 * scales produces a different box. An owner with a stable read may pass its
 * node snapshot. An id keeps the graph reads for padding, dimensions and
 * the world transform distinct, even if a reader changes between them.
 */
export function getNodeRotatedVisualBounds(
  graph: SceneGraphLike,
  input: string | BaseNode,
  observer?: {
    envelopeForNode(id: string, node: BaseNode): AffineBoxEnvelope | undefined;
    invalidNode(id: string): void;
  },
): Bounds {
  const id = typeof input === 'string' ? input : input.id;
  const node = typeof input === 'string' ? graph.getNode(input) : input;
  if (!node) {
    observer?.invalidNode(id);
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const envelope = observer?.envelopeForNode(id, node);
  const aabb = getNodeWorldCornerBounds(graph, input, envelope);
  if (!aabb) {
    observer?.invalidNode(id);
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  return padVisualBounds(node, aabb);
}

/** Add selection stroke and effect reach to a node's world corner envelope. */
export function padVisualBounds(node: BaseNode, aabb: Bounds): Bounds {
  const pad = getNodeStrokeOutset(node) + getEffectPadding(node);
  if (pad === 0) return aabb;
  return {
    x: aabb.x - pad,
    y: aabb.y - pad,
    width: aabb.width + pad * 2,
    height: aabb.height + pad * 2,
  };
}

/**
 * Bounding box enclosing every box in `boxes`. Fully degenerate 0×0 entries are
 * skipped (a zero-area box has no position to contribute); entries degenerate on
 * ONE axis (lines, single-axis paths) are kept so their endpoints participate.
 * Returns `null` when nothing contributed.
 *
 * The per-box geometry is the caller's choice (world bounds, visual bounds
 * including stroke and effect reach, …) so every union in the engine shares one
 * accumulator instead of restating the degenerate-entry rule.
 */
export function unionBounds(boxes: Iterable<Bounds>): Bounds | null {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const b of boxes) {
    if (b.width === 0 && b.height === 0) continue;
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  if (minX === Infinity) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * World-space bounding box that encloses every node in `ids`. Missing nodes
 * resolve to 0×0 and are skipped; see {@link unionBounds} for the degenerate
 * rules. Returns `null` when no id contributes any bounds.
 */
export function getUnionWorldBounds(
  graph: SceneGraphLike,
  ids: readonly string[],
): Bounds | null {
  return unionBounds(
    (function* () {
      for (const id of ids) yield getNodeWorldBounds(graph, id);
    })(),
  );
}
