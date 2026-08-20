import type { SceneGraphLike } from '@repo/engine/scene';
import type { DraftSlotPlacementV1 } from './draftSlots';

/**
 * Where a draft's slot column goes: clear of everything already on the page.
 *
 * Same rule the dev harness uses to place a generated design
 * (`frontier-dev/placeDevCandidate.ts`) — the right-most edge of the page's roots plus a gap, or 0
 * on an empty page. Two placements this deliberately is NOT:
 *
 *  - the page ORIGIN, which buries existing work under the very placeholders that are there to
 *    promise the document has not been touched;
 *  - the VIEWPORT centre, which does not solve overlap at all (the user can be panned over art) and
 *    would drag the viewport store into a run that is otherwise engine-free.
 *
 * Only `x` is derived. With the column clear of every root's right edge, no `y` can overlap
 * anything, so `y: 0` is a choice with no consequence rather than an unstated claim.
 */
const SLOT_COLUMN_GAP = 80;
const SLOT_COLUMN_WIDTH = 960;

export function slotColumnPlacement(
  graph: SceneGraphLike,
): DraftSlotPlacementV1 {
  let rightEdge: number | null = null;
  for (const rootId of graph.getRootIds()) {
    const transform = graph.getNode(rootId)?.components.transform;
    if (transform === undefined) continue;
    const edge = transform.x + transform.width;
    rightEdge = rightEdge === null ? edge : Math.max(rightEdge, edge);
  }
  return {
    x: rightEdge === null ? 0 : rightEdge + SLOT_COLUMN_GAP,
    y: 0,
    width: SLOT_COLUMN_WIDTH,
  };
}
