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
  return {
    x: b.x - pad,
    y: b.y - pad,
    width: b.width + pad * 2,
    height: b.height + pad * 2,
  };
}

/**
 * How far a box must be INFLATED to just reach the point — the per-axis (Chebyshev)
 * distance `max(dx, dy)`, or 0 when the point is inside. Deliberately NOT Euclidean:
 * `inflate` grows the box on each axis, so the box contains the point exactly once
 * it's inflated by `max(dx, dy)`. Using this metric keeps the `<= pad` filter, the
 * probe ordering, and the hit-test's AABB containment all in agreement — Euclidean
 * over-measures a corner point, which would drop it from the padded rectangle and
 * mis-order near-corner candidates.
 */
function distanceToBounds(p: Point, b: Bounds): number {
  const dx = Math.max(b.x - p.x, 0, p.x - (b.x + b.width));
  const dy = Math.max(b.y - p.y, 0, p.y - (b.y + b.height));
  return Math.max(dx, dy);
}

/**
 * The BODY grab resolver — the counterpart to a container's `hitTestLabel`.
 *
 * Every way of grabbing a node BY POINTING AT IT — select, drag-to-move, hover —
 * funnels through here, so the grab affordance lives in ONE place. (The drawn
 * selection box is the one grab that does not ask this question: its interior
 * moves the whole selection whatever lies under the pointer, so it is claimed
 * from its own geometry — see `hitTestSelectionScopeBoxes`.) It widens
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
 * NEAREST GRABBABLE WINS. When elements sit close together their padding haloes
 * overlap; a plain padded hit-test would return whichever is topmost in z-order,
 * so a pointer in the gap could grab the FARTHER element. Instead we probe
 * `hitTest` at each candidate's REAL-bounds distance in ASCENDING order (capped at
 * the pad) and return the first that resolves — the CLOSEST element, with
 * `hitTest`'s own z-order / inert / slice rules intact. Because each probe only
 * inflates far enough to reach that distance, a nearer NON-grabbable thing (an
 * inert component-set, an invisible node) is transparently SKIPPED and the probe
 * advances to the next distance, rather than blocking the grab. A pointer INSIDE
 * an element has distance 0, so interior hits behave exactly like a plain
 * hit-test on the first probe.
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
  nodeBounds: (id: string) => Bounds = (id) => getNodeVisualBounds(graph, id),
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
      b = nodeBounds(id);
      boundsById.set(id, b);
    }
    return b;
  };

  // Probe hit-test at each candidate's distance, closest first (capped at the
  // pad), and take the first hit — so the nearest GRABBABLE element wins and a
  // nearer non-grabbable one is skipped rather than blocking the grab. Distance 0
  // (pointer inside a box) is the first probe → an exact, un-padded hit-test.
  // Cost is one hit-test walk per DISTINCT candidate distance (usually 1–3, and
  // `boundsOf` memoizes the expensive per-candidate bounds); only a dense cluster
  // of tiny overlapping candidates runs meaningfully more than one walk.
  //
  // Zero is ALWAYS probed, whether or not any candidate measures zero. These
  // distances are measured from each element's UNROTATED box, while `hitTest`
  // resolves the point against the element's actual contour — which for a turned
  // element reaches outside that box. A pointer on a turned element's far corner
  // can therefore measure several units "away" from every candidate, and without
  // the zero probe an element the pointer is squarely on top of would go
  // ungrabbed whenever nothing else happened to be near.
  const distances = [
    0,
    ...[...candidateIds].map((id) => distanceToBounds(worldPoint, boundsOf(id))),
  ]
    .filter((reach) => reach <= pad)
    .sort((a, b) => a - b);

  let probed = -1;
  for (const reach of distances) {
    if (reach === probed) continue; // equidistant candidate → identical probe
    probed = reach;
    const hit = hitTest(
      graph,
      worldPoint,
      (id) => inflate(boundsOf(id), reach),
      sliceTolerance,
      selectedIds,
      candidateIds,
    );
    if (hit !== null) return hit;
  }
  return null;
}
