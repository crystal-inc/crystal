import {
  screenDistanceToWorld,
  getNodeVisualBounds,
  type Point,
  type Bounds,
  type ViewportState,
  type SpatialIndex,
} from '@repo/engine/geometry';
import { hitTest, type SceneGraphLike } from '@repo/engine/scene';
import { GRAB_HIT_PADDING, SLICE_OUTLINE_HIT_PX } from '../../config';

/** Inflate an axis-aligned box by `pad` world units on every side. */
function inflate(b: Bounds, pad: number): Bounds {
  return { x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 };
}

/** Distance from a point to an axis-aligned box; 0 when the point is inside it. */
function distanceToBounds(p: Point, b: Bounds): number {
  const dx = Math.max(b.x - p.x, 0, p.x - (b.x + b.width));
  const dy = Math.max(b.y - p.y, 0, p.y - (b.y + b.height));
  return Math.hypot(dx, dy);
}

/**
 * The BODY grab resolver — the counterpart to a container's `hitTestLabel`.
 *
 * Every way of grabbing a node on the canvas — select, drag-to-move, hover —
 * funnels through here, so the grab affordance lives in ONE place. It widens
 * each element's visual bounds by `GRAB_HIT_PADDING` SCREEN px (converted to
 * world via the viewport scale, so the reach is constant at any zoom): a
 * pointer within that reach of an element still grabs it, which keeps thin
 * strokes and small shapes easy to hit in OPEN canvas — a pointer already over
 * another element's body resolves to that element, interior-first (see NEAREST
 * WINS below), so the padding never lets you grab past what you're on top of.
 * The spatial-index candidate pre-filter
 * is widened by the same padding so a near-miss node still surfaces as a
 * candidate.
 *
 * NEAREST WINS. When two elements sit close together their padding haloes
 * overlap; a plain padded hit-test would return whichever is topmost in z-order,
 * so a pointer in the gap could grab the FARTHER element. Instead we measure the
 * pointer's distance to each candidate's REAL bounds and inflate every box by
 * only that nearest distance (capped at the pad). At that inflation ONLY the
 * closest element(s) contain the point, so `hitTest` — with its own z-order /
 * inert / slice rules intact — returns the NEAREST grabbable node. A pointer
 * INSIDE any element gives distance 0, so interior hits behave exactly like a
 * plain hit-test.
 *
 * Returns the raw deepest-visible hit id (callers apply their own drill via
 * `findClickTarget`), or `null` when nothing is within reach.
 */
export function hitTestGrab(
  graph: SceneGraphLike,
  worldPoint: Point,
  viewport: ViewportState,
  spatialIndex: SpatialIndex,
  selectedIds: ReadonlySet<string>,
): string | null {
  const pad = screenDistanceToWorld(GRAB_HIT_PADDING, viewport);
  const sliceTolerance = screenDistanceToWorld(SLICE_OUTLINE_HIT_PX, viewport);
  // Widen the candidate pre-filter by the grab padding: a point up to `pad`
  // world units OUTSIDE a node's AABB must still list it as a candidate, or the
  // padded bounds check below never gets the chance to hit it.
  const candidateIds = new Set(
    spatialIndex.search({
      x: worldPoint.x - pad,
      y: worldPoint.y - pad,
      width: pad * 2,
      height: pad * 2,
    }),
  );

  // Cache each candidate's REAL visual bounds — used both to measure the nearest
  // distance AND as the base the hit-test inflates, so the two can never diverge.
  const boundsById = new Map<string, Bounds>();
  const boundsOf = (id: string): Bounds => {
    let b = boundsById.get(id);
    if (b === undefined) {
      b = getNodeVisualBounds(graph, id);
      boundsById.set(id, b);
    }
    return b;
  };

  // The nearest candidate's distance drives the inflation, so the closest element
  // wins the overlap. Inside an element → 0 → an un-padded (exact) hit-test.
  let nearest = Infinity;
  for (const id of candidateIds) {
    const d = distanceToBounds(worldPoint, boundsOf(id));
    if (d < nearest) nearest = d;
  }
  const reach = Math.min(nearest, pad);

  const hit = hitTest(
    graph,
    worldPoint,
    (id) => inflate(boundsOf(id), reach),
    sliceTolerance,
    selectedIds,
    candidateIds,
  );
  if (hit !== null) return hit;

  // The nearest box's node wasn't grabbable (e.g. an inert container lies between
  // the pointer and a real element). Fall back to the full-padding lenient pass
  // so a near-miss still grabs SOMETHING within reach — the pre-nearest behaviour.
  if (reach < pad) {
    return hitTest(
      graph,
      worldPoint,
      (id) => inflate(boundsOf(id), pad),
      sliceTolerance,
      selectedIds,
      candidateIds,
    );
  }
  return null;
}
