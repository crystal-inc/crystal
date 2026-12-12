import {
  getIntersectionArea,
  getNodeWorldBounds,
  getUnionWorldBounds,
  PLACE_RIGHT_GAP,
  type Point,
} from '@repo/engine/geometry';
import { getParentingConfig, type BaseNode } from '@repo/engine/nodes';
import {
  insertionPointsAfter,
  type DuplicateForestPlacement,
  type DuplicateRootPlacement,
  type PreparedDuplicateForest,
} from '@repo/engine/operations';
import { getNodeAutoLayout, isCurrentFlexFlowChild } from '@repo/engine/layout';
import type { SceneGraphLike } from '@repo/engine/scene';

/**
 * Where Cmd/Ctrl+D puts each copy. Every copy goes directly after its
 * original in the original's parent: one step above it in z-order and, in an
 * auto layout parent, the next item in the flow (which then positions it).
 * The position is one offset for the whole selection, so copies keep their
 * arrangement:
 *
 *  - an explicit offset: each copy lands that far from its original. Cmd/Ctrl+D
 *    passes the offset of the last duplicate when the selection is its copies
 *    (perhaps moved since), so duplicating again continues a row or a column at
 *    the same spacing; `{ x: 0, y: 0 }` is in place;
 *  - `'auto'`: when every original is a container at the page root (a screen,
 *    a section), the copies land to the right of the selection,
 *    `PLACE_RIGHT_GAP` clear of it and of anything already there, aligned with
 *    its top. A copy stacked exactly on a top-level container would hide the
 *    original and look as if nothing had happened. Anything else is copied in
 *    place, on top of the original, where its context is.
 */
export function planDuplicatePlacement(
  graph: SceneGraphLike,
  forest: PreparedDuplicateForest,
  placement: Point | 'auto',
): DuplicateForestPlacement {
  const roots = forest.rootsInInsertionOrder;
  const points = insertionPointsAfter(
    graph,
    roots.map((root) => root.anchorId),
  );
  const offset =
    placement === 'auto'
      ? besideTopLevelContainers(
          graph,
          roots.map((root) => root.sourceId),
        )
      : placement;
  const placed = new Map<string, DuplicateRootPlacement>();
  roots.forEach((root, i) => {
    const point = points[i];
    if (!point) return;
    const source = graph.getNode(root.sourceId);
    // A variant's copy stands beside its Component Set, as an instance: its
    // place is the set's to decide, not an offset from the variant.
    const offsetApplies =
      offset !== null &&
      source !== undefined &&
      root.anchorId === root.sourceId &&
      !isPlacedByFlow(graph, source);
    placed.set(
      root.resultId,
      offsetApplies
        ? {
            ...point,
            transform: {
              x: source.components.transform.x + offset.x,
              y: source.components.transform.y + offset.y,
            },
          }
        : point,
    );
  });
  return placed;
}

/** An auto layout parent positions its flow children itself. */
function isPlacedByFlow(graph: SceneGraphLike, node: BaseNode): boolean {
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined;
  return (
    parent !== undefined &&
    getNodeAutoLayout(parent) !== null &&
    isCurrentFlexFlowChild(node)
  );
}

/**
 * The shift that puts top-level containers' copies to their right, clear of
 * every other page root; `null` unless every original is such a container.
 */
function besideTopLevelContainers(
  graph: SceneGraphLike,
  sourceIds: readonly string[],
): Point | null {
  const sources = sourceIds.map((id) => graph.getNode(id));
  if (
    sources.length === 0 ||
    sources.some(
      (node) =>
        !node ||
        node.parentId !== null ||
        !getParentingConfig(node).acceptsChildren,
    )
  )
    return null;
  const block = getUnionWorldBounds(graph, sourceIds);
  if (!block) return null;
  const sourceSet = new Set(sourceIds);
  const others = graph
    .getRootIds()
    .filter((id) => !sourceSet.has(id))
    .map((id) => getNodeWorldBounds(graph, id));
  let x = block.x + block.width + PLACE_RIGHT_GAP;
  // Step past each root the block would land on; each step only moves right,
  // so this ends after at most one step per root.
  for (;;) {
    const landing = { ...block, x };
    const blocker = others.find(
      (other) => getIntersectionArea(landing, other) > 0,
    );
    if (!blocker) break;
    x = blocker.x + blocker.width + PLACE_RIGHT_GAP;
  }
  return { x: x - block.x, y: 0 };
}
