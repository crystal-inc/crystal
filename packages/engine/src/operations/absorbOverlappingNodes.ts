import type { SceneGraphLike } from '../scene/SceneGraphLike';
import {
  getNodeWorldBounds,
  overlapsFrame,
  DROP_OVERLAP_THRESHOLD,
} from '../geometry/bounds';
import type { Bounds } from '../geometry/types';
import {
  canAcceptChildInGraph,
  getParentingConfig,
} from '../nodes/typeConfig/accessors';
import type { BaseNode } from '../nodes/types';
import { localPositionUnderParent } from '../geometry';
import { devTrace, devTraceObjectId } from '@repo/shared';
import {
  applyPreparedSiblingReparent,
  type PreparedSiblingReparent,
} from './reparentSiblings';

/**
 * Prepare sibling nodes that overlap the absorber's bounds by at least
 * `DROP_OVERLAP_THRESHOLD`. Uses the same geometric predicate
 * (`overlapsFrame`) as the frame drag-target detector: the criterion for
 * "this element fits in this container" is uniform across gestures. Returns
 * final local transforms without mutating the graph, so callers may plan from
 * a preview graph and apply inside a later atomic transaction.
 *
 * Absorbed nodes keep their absolute world positions. Siblings rejected by
 * `canAcceptChild` (e.g., slice which is rootOnly) are skipped.
 */
export function prepareSiblingAbsorption(
  graph: SceneGraphLike,
  absorberId: string,
): PreparedSiblingReparent | null {
  return prepareSiblingAbsorptions(graph, [absorberId])[0] ?? null;
}

type SiblingGeometry = { node: BaseNode; bounds: Bounds };

/**
 * Prepare the absorptions owed by layers placed together in one action (a
 * multi-layer drag, a duplicate, a Layers-panel move): every placed absorber
 * plans its own, and a layer placed in the same action is never absorbed by
 * one of them, since it was put where it is on purpose. `alsoExclude` names
 * further layers no absorber may take (a duplicate's sources). Each layer is
 * taken by at most one absorber, the first placed one that overlaps it. All
 * plans read the graph as it is, so apply them only after preparing all.
 */
export function prepareSiblingAbsorptions(
  graph: SceneGraphLike,
  placedIds: Iterable<string>,
  alsoExclude: Iterable<string> = [],
): readonly PreparedSiblingReparent[] {
  const placed = [...placedIds];
  const unavailable = new Set([...placed, ...alsoExclude]);
  const absorptions: PreparedSiblingReparent[] = [];
  // Sibling order and geometry are read at most once per candidate during
  // this plan. No graph writes occur until all plans have been prepared.
  const byParent = new Map<
    string | null,
    Map<string, SiblingGeometry | undefined>
  >();
  for (const absorberId of placed) {
    const absorber = graph.getNode(absorberId);
    if (!absorber || !getParentingConfig(absorber).absorbsSiblingsOnPlace)
      continue;
    const { width, height } = absorber.components.transform;
    if (width <= 0 || height <= 0) continue;

    let siblings = byParent.get(absorber.parentId);
    if (!siblings) {
      siblings = new Map();
      for (const id of graph.getChildIds(absorber.parentId))
        if (!unavailable.has(id)) siblings.set(id, undefined);
      byParent.set(absorber.parentId, siblings);
    }
    if (siblings.size === 0) continue;

    const absorberBounds = getNodeWorldBounds(graph, absorberId);
    const children: PreparedSiblingReparent['children'][number][] = [];
    for (const [id, cached] of siblings) {
      if (unavailable.has(id)) {
        siblings.delete(id);
        continue;
      }
      let candidate = cached;
      if (!candidate) {
        const node = graph.getNode(id);
        if (!node) {
          siblings.delete(id);
          continue;
        }
        candidate = { node, bounds: getNodeWorldBounds(graph, id) };
        siblings.set(id, candidate);
      }
      const { node, bounds } = candidate;
      // Placing a section over a larger sibling leaves that sibling in place.
      if (
        bounds.width > absorberBounds.width ||
        bounds.height > absorberBounds.height ||
        !overlapsFrame(bounds, absorberBounds, DROP_OVERLAP_THRESHOLD) ||
        !canAcceptChildInGraph(graph, absorber, node)
      )
        continue;
      // Keep the drawn position when the absorber's axes are rotated.
      const local = localPositionUnderParent(graph, id, absorberId);
      children.push({ id, localX: local.x, localY: local.y });
      unavailable.add(id);
      siblings.delete(id);
    }
    if (children.length > 0)
      absorptions.push({ targetParentId: absorberId, children });
  }
  return absorptions;
}

/** Apply {@link prepareSiblingAbsorptions} for layers placed together. */
export function absorbAfterPlacing(
  graph: SceneGraphLike,
  placedIds: Iterable<string>,
): void {
  for (const prepared of prepareSiblingAbsorptions(graph, placedIds))
    applyPreparedSiblingReparent(graph, prepared);
}

export function absorbOverlappingNodes(
  graph: SceneGraphLike,
  absorberId: string,
): void {
  const prepared = prepareSiblingAbsorption(graph, absorberId);
  if (prepared) applyPreparedSiblingReparent(graph, prepared);
}

/**
 * Conditionally runs `absorbOverlappingNodes` if the node's type config opts
 * in via `parenting.absorbsSiblingsOnPlace`. Call after any placement:
 * creation (draw, paste, duplicate, programmatic insert), move (canvas
 * drag-end, layer-panel reparent). The helper is a no-op for nodes whose
 * type doesn't opt in (currently: everything except section).
 */
export function maybeAbsorbAfterPlace(
  graph: SceneGraphLike,
  nodeId: string,
): void {
  const node = graph.getNode(nodeId);
  if (!node) {
    devTrace('absorb.skipped-missing-node', () => ({
      graph: devTraceObjectId(graph as object, 'graph-capability'),
      nodeId,
    }));
    return;
  }
  const absorbs = getParentingConfig(node).absorbsSiblingsOnPlace;
  devTrace('absorb.evaluated', () => ({
    graph: devTraceObjectId(graph as object, 'graph-capability'),
    nodeId,
    type: node.type,
    parentId: node.parentId,
    absorbs,
  }));
  if (!absorbs) return;
  absorbOverlappingNodes(graph, nodeId);
  devTrace('absorb.completed', () => ({
    nodeId,
    exists: graph.getNode(nodeId) !== undefined,
    parentId: graph.getNode(nodeId)?.parentId ?? null,
  }));
}
