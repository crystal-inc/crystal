import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode } from '../nodes/types';
import {
  getNodeWorldBounds,
  overlapsFrame,
  DROP_OVERLAP_THRESHOLD,
} from '../geometry/bounds';
import {
  canAcceptChildInGraph,
  getParentingConfig,
} from '../nodes/typeConfig/accessors';
import { localPositionUnderParent } from '../geometry';
import { devTrace, devTraceObjectId } from '@repo/shared';

export interface PreparedSiblingAbsorption {
  readonly absorberId: string;
  readonly children: readonly {
    readonly id: string;
    readonly localX: number;
    readonly localY: number;
  }[];
}

export interface ReversibleSiblingAbsorption {
  readonly prepared: PreparedSiblingAbsorption;
  readonly originals: readonly {
    readonly id: string;
    readonly parentId: string | null;
    readonly index: number;
    readonly transform: BaseNode['components']['transform'];
  }[];
}

/**
 * Prepare sibling nodes that overlap the absorber's bounds by at least
 * `DROP_OVERLAP_THRESHOLD`. Uses the same geometric predicate
 * (`overlapsFrame`) as the frame drag-target detector — the criterion for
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
): PreparedSiblingAbsorption | null {
  const absorber = graph.getNode(absorberId);
  if (!absorber) return null;
  if (!getParentingConfig(absorber).absorbsSiblingsOnPlace) return null;

  const absorberBounds = getNodeWorldBounds(graph, absorberId);
  if (absorberBounds.width <= 0 || absorberBounds.height <= 0) return null;
  const siblingIds = [...graph.getChildIds(absorber.parentId)];

  const children: PreparedSiblingAbsorption['children'][number][] = [];

  for (const siblingId of siblingIds) {
    if (siblingId === absorberId) continue;
    const sibling = graph.getNode(siblingId);
    if (!sibling) continue;

    const siblingBounds = getNodeWorldBounds(graph, siblingId);
    if (!overlapsFrame(siblingBounds, absorberBounds, DROP_OVERLAP_THRESHOLD))
      continue;

    // Skip siblings larger than the container in either dimension. Absorb fires
    // when the container is placed (not the child) — dropping an absorber onto
    // a bigger sibling is "I placed it over/under" not "I dropped it into".
    if (
      siblingBounds.width > absorberBounds.width ||
      siblingBounds.height > absorberBounds.height
    )
      continue;

    if (!canAcceptChildInGraph(graph, absorber, sibling)) continue;
    // Resolved against the absorber's own axes, NOT as a difference of world
    // positions: the sibling becomes a child of the absorber, so its stored
    // position is measured along the absorber's axes. Under a rotated ancestor
    // the two differ by that rotation, which would jump the absorbed node.
    const local = localPositionUnderParent(graph, siblingId, absorberId);
    children.push({
      id: siblingId,
      localX: local.x,
      localY: local.y,
    });
  }

  return children.length > 0 ? { absorberId, children } : null;
}

export function applyPreparedSiblingAbsorption(
  graph: SceneGraphLike,
  prepared: PreparedSiblingAbsorption,
): void {
  graph.batchUpdate(() => {
    for (const child of prepared.children) {
      const childNode = graph.getNode(child.id);
      const absorber = graph.getNode(prepared.absorberId);
      if (!childNode || !absorber || child.id === prepared.absorberId) continue;

      const liveSiblings = new Set(graph.getChildIdsLive(childNode.parentId));
      if (
        !liveSiblings.has(child.id) ||
        !liveSiblings.has(prepared.absorberId) ||
        hasLiveDescendant(graph, child.id, prepared.absorberId)
      ) {
        continue;
      }
      if (!canAcceptChildInGraph(graph, absorber, childNode)) continue;

      graph.moveNode(child.id, prepared.absorberId);
      graph.updateComponent(child.id, 'transform', {
        x: child.localX,
        y: child.localY,
      });
    }
  });
}

/**
 * Capture both the absorption plan and the exact hierarchy state needed to
 * reverse it. History owners can keep this opaque value instead of rebuilding
 * engine-owned parenting details at the interaction layer.
 */
export function prepareReversibleSiblingAbsorption(
  graph: SceneGraphLike,
  absorberId: string,
): ReversibleSiblingAbsorption | null {
  const prepared = prepareSiblingAbsorption(graph, absorberId);
  if (!prepared) return null;
  return prepareReversibleSiblingAbsorptionFromPlan(graph, prepared);
}

/** Attach exact reversal state to any engine-owned sibling-reparent plan. */
export function prepareReversibleSiblingAbsorptionFromPlan(
  graph: SceneGraphLike,
  prepared: PreparedSiblingAbsorption,
): ReversibleSiblingAbsorption {
  const originals = prepared.children.flatMap(({ id }) => {
    const child = graph.getNode(id);
    if (!child) return [];
    return [
      {
        id,
        parentId: child.parentId,
        index: [...graph.getChildIds(child.parentId)].indexOf(id),
        transform: { ...child.components.transform },
      },
    ];
  });
  return { prepared, originals };
}

export function applyReversibleSiblingAbsorption(
  graph: SceneGraphLike,
  reversible: ReversibleSiblingAbsorption,
): void {
  applyPreparedSiblingAbsorption(graph, reversible.prepared);
}

export function revertReversibleSiblingAbsorption(
  graph: SceneGraphLike,
  reversible: ReversibleSiblingAbsorption,
): void {
  graph.batchUpdate(() => {
    for (const original of reversible.originals) {
      const child = graph.getNode(original.id);
      if (!child || child.parentId !== reversible.prepared.absorberId) continue;
      const originalParent =
        original.parentId === null ? null : graph.getNode(original.parentId);
      const canRestoreExactly =
        original.parentId === null ||
        (originalParent != null &&
          canAcceptChildInGraph(graph, originalParent, child));
      if (canRestoreExactly) {
        graph.moveNode(original.id, original.parentId, original.index);
        graph.updateComponent(original.id, 'transform', original.transform);
        continue;
      }

      // A concurrent or later policy change can make the captured parent
      // illegal. Root is always a legal destination; preserving the child's
      // current visible position there prevents the absorber's later removal
      // from deleting content that can no longer be restored exactly.
      const rootPosition = localPositionUnderParent(graph, original.id, null);
      graph.moveNode(original.id, null);
      graph.updateComponent(original.id, 'transform', {
        ...original.transform,
        x: rootPosition.x,
        y: rootPosition.y,
      });
    }
  });
}

function hasLiveDescendant(
  graph: SceneGraphLike,
  rootId: string,
  candidateId: string,
): boolean {
  const visited = new Set<string>();
  const pending = [...graph.getChildIdsLive(rootId)];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (id === candidateId) return true;
    if (visited.has(id)) continue;
    visited.add(id);
    pending.push(...graph.getChildIdsLive(id));
  }
  return false;
}

export function absorbOverlappingNodes(
  graph: SceneGraphLike,
  absorberId: string,
): void {
  const prepared = prepareSiblingAbsorption(graph, absorberId);
  if (prepared) applyPreparedSiblingAbsorption(graph, prepared);
}

/**
 * Conditionally runs `absorbOverlappingNodes` if the node's type config opts
 * in via `parenting.absorbsSiblingsOnPlace`. Call after any placement —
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
