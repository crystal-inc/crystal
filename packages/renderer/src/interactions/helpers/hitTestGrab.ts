import {
  screenDistanceToWorld,
  getNodeVisualBounds,
  type Point,
  type Bounds,
  type ViewportState,
  type SpatialIndex,
} from '@repo/engine/geometry';
import { hitTest, nodeHitDistance, type SceneGraphLike } from '@repo/engine/scene';
import { GRAB_HIT_PADDING, SLICE_OUTLINE_HIT_PX } from '../../config';

/**
 * The BODY grab resolver — the counterpart to a container's `hitTestLabel`.
 *
 * Every way of grabbing a node BY POINTING AT IT — select, drag-to-move, hover —
 * funnels through here, so the grab affordance lives in ONE place. (The drawn
 * selection box is the one grab that does not ask this question: its interior
 * moves the whole selection whatever lies under the pointer, so it is claimed
 * from its own geometry — see `hitTestSelectionScopeBoxes`.)
 *
 * An element is grabbable from within `GRAB_HIT_PADDING` SCREEN px OF THE SHAPE
 * IT DRAWS (converted to world units via the viewport scale, so the reach is
 * constant at any zoom). It is a DISTANCE to the outline, not a box around it,
 * which is what makes the allowance the same everywhere: a hairline path, the
 * tip of a star and the turned edge of a rectangle each stay grabbable from the
 * same short reach, and none of them needs a rule of its own. A pointer already
 * over another element's body resolves to that element, interior-first (see
 * NEAREST WINS below), so the allowance never lets you grab past what you are
 * on top of. The spatial-index candidate pre-filter is widened by the same
 * reach so a near-miss node still surfaces as a candidate.
 *
 * NEAREST GRABBABLE WINS. When elements sit close together their allowances
 * overlap; a plain padded hit-test would return whichever is topmost in
 * z-order, so a pointer in the gap could grab the FARTHER element. Instead we
 * ask each candidate how near it is — `nodeHitDistance`, the same measurement
 * `hitTest` compares against its tolerance, so the two can never disagree — and
 * probe `hitTest` at those distances in ASCENDING order, returning the first
 * that resolves. That is the CLOSEST element, with `hitTest`'s own z-order /
 * inert / slice rules intact, and an exact tie still goes to the topmost.
 * Because each probe only forgives as far as that distance, a nearer
 * NON-grabbable thing (an inert component-set, an invisible node) is
 * transparently SKIPPED and the probe advances, rather than blocking the grab.
 * A pointer ON an element measures 0, so interior hits are decided by the first,
 * exact probe.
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
  // Widen the candidate pre-filter by the WIDEST allowance any node can be
  // granted: a point that far OUTSIDE a node's AABB must still list it as a
  // candidate, or the distance below never gets the chance to forgive it. A
  // slice's band is its own and is wider than the body allowance, so sizing
  // this by the body allowance alone would quietly clip the outer edge of it.
  const window = Math.max(pad, sliceTolerance);
  const candidateIds = new Set(
    spatialIndex.search({
      x: worldPoint.x - window,
      y: worldPoint.y - window,
      width: window * 2,
      height: window * 2,
    }),
  );

  // Cache each candidate's visual bounds — the box rule for a node that draws
  // no contour, read by the distance AND by the hit-test, so the two can never
  // diverge.
  const boundsById = new Map<string, Bounds>();
  const boundsOf = (id: string): Bounds => {
    let b = boundsById.get(id);
    if (b === undefined) {
      b = nodeBounds(id);
      boundsById.set(id, b);
    }
    return b;
  };

  // Probe at each candidate's distance, closest first, and take the first hit —
  // so the nearest GRABBABLE element wins and a nearer non-grabbable one is
  // skipped rather than blocking the grab. Cost is one hit-test walk per
  // DISTINCT distance (usually 1–3, and `boundsOf` memoizes the expensive
  // per-candidate bounds); only a dense cluster of tiny overlapping candidates
  // runs meaningfully more than one walk.
  const distances = [...candidateIds]
    .map((id) =>
      nodeHitDistance(graph, id, worldPoint, boundsOf, sliceTolerance, selectedIds, pad),
    )
    .filter((reach) => reach <= pad)
    .sort((a, b) => a - b);

  let probed = -1;
  for (const reach of distances) {
    if (reach === probed) continue; // equidistant candidate → identical probe
    probed = reach;
    const hit = hitTest(
      graph,
      worldPoint,
      boundsOf,
      sliceTolerance,
      selectedIds,
      candidateIds,
      reach,
    );
    if (hit !== null) return hit;
  }
  return null;
}
