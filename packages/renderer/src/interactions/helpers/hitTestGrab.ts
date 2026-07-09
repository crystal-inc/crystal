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

/**
 * The BODY grab resolver — the counterpart to a container's `hitTestLabel`.
 *
 * Every way of grabbing a node on the canvas — select, drag-to-move, hover —
 * funnels through here, so the grab affordance lives in ONE place. It widens
 * each element's visual bounds by `GRAB_HIT_PADDING` SCREEN px (converted to
 * world via the viewport scale, so the reach is constant at any zoom): a
 * pointer within that reach of an element still grabs it, which keeps thin
 * strokes and small shapes easy to hit. The spatial-index candidate pre-filter
 * is widened by the same padding so a near-miss node still surfaces as a
 * candidate.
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
  return hitTest(
    graph,
    worldPoint,
    (id) => inflate(getNodeVisualBounds(graph, id), pad),
    sliceTolerance,
    selectedIds,
    candidateIds,
  );
}
