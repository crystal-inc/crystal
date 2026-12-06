import {
  screenDistanceToWorld,
  type Point,
  type ViewportState,
  type SpatialIndex,
} from '@repo/engine/geometry';
import {
  hitTest,
  nodeHitDistance,
  type EffectiveNodeBox,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { UnindexedNodeSearch } from '../../rendering/helpers/liveGestureCandidates';
import type { ArrivalStagingRead } from '../../core/arrivalStaging/types';
import { noteInteractionOp } from '../interactionCost';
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
 * `searchUnindexed` is a second index for the nodes the first one is WRONG
 * about. `spatialIndex` is built from committed bounds and is not rebuilt
 * mid-gesture, so an element a gesture has MOVED is still filed where it
 * started: the search below would not list it at the place it is drawn, and
 * nothing downstream could then recover it. It is asked the SAME rect, its
 * answers join the same candidate set and are measured by the same rules, so a
 * moved element is neither privileged nor exempt — it is simply findable.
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
  effectiveBox?: (id: string) => EffectiveNodeBox | null,
  searchUnindexed?: UnindexedNodeSearch,
  staging?: Pick<ArrivalStagingRead, 'isStaged'>,
): string | null {
  noteInteractionOp('hitTestGrab');
  const pad = screenDistanceToWorld(GRAB_HIT_PADDING, viewport);
  const sliceTolerance = screenDistanceToWorld(SLICE_OUTLINE_HIT_PX, viewport);
  // Widen the candidate pre-filter by the WIDEST allowance any node can be
  // granted: a point that far OUTSIDE a node's AABB must still list it as a
  // candidate, or the distance below never gets the chance to forgive it. A
  // slice's band has its own allowance, so sizing
  // this by the body allowance alone would quietly clip the outer edge of it.
  const window = Math.max(pad, sliceTolerance);
  const searchRect = {
    x: worldPoint.x - window,
    y: worldPoint.y - window,
    width: window * 2,
    height: window * 2,
  };
  const candidateIds = new Set(spatialIndex.search(searchRect));
  if (searchUnindexed) {
    for (const id of searchUnindexed(searchRect)) candidateIds.add(id);
  }
  // Both sources can hold boxes for nodes that have just left the canvas.
  if (staging) {
    for (const id of candidateIds)
      if (staging.isStaged(id)) candidateIds.delete(id);
  }

  // Cache each candidate's effective box — resolving an instance's root is a
  // graph walk, and the measurement below and every probe after it ask the same
  // question of the same node. Memoizing also guarantees they get the same
  // ANSWER: two walks that resolved independently could disagree, and the whole
  // point of measuring first and probing after is that they cannot.
  const boxById = new Map<string, EffectiveNodeBox | null>();
  const boxOf =
    effectiveBox === undefined
      ? undefined
      : (id: string): EffectiveNodeBox | null => {
          if (!boxById.has(id)) boxById.set(id, effectiveBox(id));
          return boxById.get(id) ?? null;
        };

  // Probe at each candidate's distance, closest first, and take the first hit —
  // so the nearest GRABBABLE element wins and a nearer non-grabbable one is
  // skipped rather than blocking the grab. Cost is one hit-test walk per
  // DISTINCT distance (usually 1–3); only a dense cluster of tiny overlapping
  // candidates runs meaningfully more than one walk.
  const distances = [...candidateIds]
    .map((id) =>
      nodeHitDistance(
        graph,
        id,
        worldPoint,
        sliceTolerance,
        selectedIds,
        pad,
        boxOf,
      ),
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
      sliceTolerance,
      selectedIds,
      candidateIds,
      reach,
      boxOf,
    );
    if (hit !== null) return hit;
  }
  return null;
}
