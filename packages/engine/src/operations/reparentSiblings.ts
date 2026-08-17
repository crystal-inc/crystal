import { localPositionUnderParent } from '../geometry';
import { canAcceptChildInGraph } from '../nodes/typeConfig/accessors';
import type { BaseNode } from '../nodes/types';
import type { SceneGraphLike } from '../scene/SceneGraphLike';

export interface PreparedSiblingReparent {
  readonly targetParentId: string;
  readonly children: readonly {
    readonly id: string;
    readonly localX: number;
    readonly localY: number;
  }[];
}

export interface ReversibleSiblingReparent {
  readonly prepared: PreparedSiblingReparent;
  readonly originals: readonly {
    readonly id: string;
    readonly parentId: string | null;
    readonly index: number;
    readonly transform: BaseNode['components']['transform'];
  }[];
}

/** Attach exact reversal state to an engine-owned sibling-reparent plan. */
export function prepareReversibleSiblingReparent(
  graph: SceneGraphLike,
  prepared: PreparedSiblingReparent,
): ReversibleSiblingReparent {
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

export function applyPreparedSiblingReparent(
  graph: SceneGraphLike,
  prepared: PreparedSiblingReparent,
): void {
  graph.batchUpdate(() => {
    for (const child of prepared.children) {
      const childNode = graph.getNode(child.id);
      const targetParent = graph.getNode(prepared.targetParentId);
      if (!childNode || !targetParent || child.id === prepared.targetParentId)
        continue;

      const liveSiblings = new Set(graph.getChildIdsLive(childNode.parentId));
      if (
        !liveSiblings.has(child.id) ||
        !liveSiblings.has(prepared.targetParentId) ||
        hasLiveDescendant(graph, child.id, prepared.targetParentId)
      ) {
        continue;
      }
      if (!canAcceptChildInGraph(graph, targetParent, childNode)) continue;

      graph.moveNode(child.id, prepared.targetParentId);
      graph.updateComponent(child.id, 'transform', {
        x: child.localX,
        y: child.localY,
      });
    }
  });
}

export function applyReversibleSiblingReparent(
  graph: SceneGraphLike,
  reversible: ReversibleSiblingReparent,
): void {
  applyPreparedSiblingReparent(graph, reversible.prepared);
}

export function revertReversibleSiblingReparent(
  graph: SceneGraphLike,
  reversible: ReversibleSiblingReparent,
): void {
  graph.batchUpdate(() => {
    for (const original of reversible.originals) {
      const child = graph.getNode(original.id);
      if (!child || child.parentId !== reversible.prepared.targetParentId)
        continue;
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
