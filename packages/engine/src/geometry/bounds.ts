import type { Bounds } from './types';
import type { SceneGraphLike } from "../scene/SceneGraphLike";
import { getWorldTransform } from './worldTransform';
import { getRotatedCornersWorld, boundsFromPoints } from './transform';
import { hasComponent, type BaseNode } from '../nodes';

/**
 * Default overlap ratio used to decide whether an element "fits" inside a
 * container — used by both drop-target detection (frame drag-over) and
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

export function getIntersectionArea(a: Bounds, b: Bounds): number {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  return x2 > x && y2 > y ? (x2 - x) * (y2 - y) : 0;
}

/**
 * Returns true when `marquee` overlaps the rectangular outline of `nodeBounds`
 * — i.e. either crosses any edge or fully encloses it. Returns false when
 * `marquee` lies strictly inside the interior (touches no edge). Use this for
 * outline-only selection semantics like slice nodes.
 */
export function marqueeOverlapsOutline(nodeBounds: Bounds, marqueeBounds: Bounds): boolean {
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
 * The maximum number of world-units a node's strokes extend OUTSIDE its
 * transform bounding box. Use to compute visual hit-test bounds:
 * { x: x - outset, y: y - outset, width: width + 2*outset, height: height + 2*outset }
 *
 * For each stroke:
 *   - 'inside'   → 0
 *   - 'center'   → width / 2
 *   - 'outside'  → width
 * Returns the max across all visible strokes. 0 if no strokes.
 */
export function getNodeStrokeOutset(node: BaseNode): number {
  if (!hasComponent(node, 'strokes')) return 0;
  let max = 0;
  for (const stroke of node.components.strokes.strokes) {
    if (!stroke.visible) continue;
    const w = stroke.width ?? 0;
    let outset = 0;
    if (stroke.position === 'outside') outset = w;
    else if (stroke.position === 'center') outset = w / 2;
    else outset = 0; // 'inside' or other
    if (outset > max) max = outset;
  }
  return max;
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
  const outset = getNodeStrokeOutset(node);
  return {
    x: x - outset,
    y: y - outset,
    width: t.width + outset * 2,
    height: t.height + outset * 2,
  };
}

/**
 * Maximum number of world-units a node's visible effects extend OUTSIDE its
 * geometry box. For each visible effect, the reach is
 * `radius + (spread ?? 0) + max(|offset.x|, |offset.y|)` — the blur radius and
 * spread grow the painted region symmetrically, and the offset shifts the
 * shadow further in one direction. Returns the max across all visible effects,
 * 0 if none. Padding is applied uniformly on all sides (a conservative AABB
 * inflation), so a directional drop shadow still stays inside the box.
 */
export function getEffectPadding(node: BaseNode): number {
  if (!hasComponent(node, 'effects')) return 0;
  let max = 0;
  for (const effect of node.components.effects.effects) {
    if (!effect.visible) continue;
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
 * box), this rotates the node's own corners around its own center by the world
 * rotation before taking the axis-aligned min/max — so a rotated node reports
 * the box that actually encloses its painted extent.
 *
 * NOTE: world rotation here follows the existing `getWorldTransform` model,
 * which sums ancestor rotations additively and does NOT rotate child positions
 * by ancestor rotation (scaleX/scaleY are fixed at 1). A node under a rotated
 * parent therefore has an AABB that diverges from true screen geometry — a
 * pre-existing engine limitation. Matching it keeps this index in step with
 * hit-testing and selection bounds.
 *
 * TODO(composed-affine-bounds): a correct, render-core-matching composed affine
 * already exists (`nodeWorldAffine` / `getNodeWorldAabb` in `affine.ts`). Moving
 * this onto it is deferred because it must migrate the WHOLE set at once —
 * `getNodeVisualBounds` + `getNodeWorldBounds` (the hit-test path), the renderer's
 * selection chrome, and the Rust `render/effects/reach.rs` twin — behind the SSIM
 * parity gate. Migrating this function ALONE desyncs the spatial index from the
 * additive hit-test path (a nested-rotated node becomes unclickable); that exact
 * regression was introduced and reverted once already. Keep every consumer on ONE
 * model until the whole set moves together.
 */
export function getNodeRotatedVisualBounds(
  graph: SceneGraphLike,
  id: string,
): Bounds {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0, width: 0, height: 0 };
  const t = node.components.transform;
  const { x, y, rotation } = getWorldTransform(graph, id);

  const aabb = boundsFromPoints(getRotatedCornersWorld(x, y, t.width, t.height, rotation));

  const pad = getNodeStrokeOutset(node) + getEffectPadding(node);
  return {
    x: aabb.x - pad,
    y: aabb.y - pad,
    width: aabb.width + pad * 2,
    height: aabb.height + pad * 2,
  };
}

/**
 * World-space bounding box that encloses every node in `ids`. Missing nodes
 * and 0×0 entries are skipped (a zero-area node has no position contribution);
 * zero-width or zero-height entries (lines, single-axis paths) are kept so
 * their endpoints participate in the union. Returns `null` when no id
 * contributes any bounds.
 */
export function getUnionWorldBounds(
  graph: SceneGraphLike,
  ids: readonly string[],
): Bounds | null {
  if (ids.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const id of ids) {
    const b = getNodeWorldBounds(graph, id);
    if (b.width === 0 && b.height === 0) continue;
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  if (minX === Infinity) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
