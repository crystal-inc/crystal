import {
  getIntersectionArea,
  getNodeRotatedVisualBounds,
  PLACE_RIGHT_GAP,
  unionBounds,
  type Bounds,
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
 * How a duplicate's copies are positioned (`planDuplicatePlacement`):
 *
 *  - a point: each copy lands exactly that far from its original;
 *    `{ x: 0, y: 0 }` is in place;
 *  - `'auto'`: containers standing free (at the page root, or in a section)
 *    get their copies beside them, clear of their neighbours; anything else is
 *    copied in place;
 *  - `{ repeat }`: the offset of the last duplicate, again; copies of free
 *    standing containers still step past a neighbour they would land on.
 */
export type DuplicatePlacement = Point | 'auto' | { readonly repeat: Point };

/**
 * Where Cmd/Ctrl+D puts each copy. Every copy goes directly after its
 * original in the original's parent: one step above it in z-order and, in an
 * auto layout parent, the next item in the flow (which then positions it).
 * The position is one offset for the whole selection, so copies keep their
 * arrangement (see `DuplicatePlacement`).
 *
 * Containers stand free when every original is one and they share a parent
 * that is the page or a section (a screen, a section, a frame inside a
 * section). Their copies land to the right of the selection, `PLACE_RIGHT_GAP`
 * clear of it and of every other layer of that parent, aligned with its top:
 * a copy stacked exactly on a free-standing container would hide the original
 * and look as if nothing had happened. A section grows to hold the copies
 * (`growSectionsToHold`). Anything else is copied in place, on top of the
 * original, where its context is. Boxes are the rotated, visual ones: what is
 * drawn, stroke and shadow included.
 */
export function planDuplicatePlacement(
  graph: SceneGraphLike,
  forest: PreparedDuplicateForest,
  placement: DuplicatePlacement,
): DuplicateForestPlacement {
  const roots = forest.rootsInInsertionOrder;
  const points = insertionPointsAfter(
    graph,
    roots.map((root) => root.anchorId),
  );
  const offset = resolveOffset(
    graph,
    roots.map((root) => root.sourceId),
    placement,
  );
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

function resolveOffset(
  graph: SceneGraphLike,
  sourceIds: readonly string[],
  placement: DuplicatePlacement,
): Point | null {
  if (placement === 'auto') {
    const free = freeStanding(graph, sourceIds);
    return free
      ? clearOfNeighbours(free, {
          x: free.block.width + PLACE_RIGHT_GAP,
          y: 0,
        })
      : null;
  }
  if ('repeat' in placement) {
    const free = freeStanding(graph, sourceIds);
    return free ? clearOfNeighbours(free, placement.repeat) : placement.repeat;
  }
  return placement;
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

interface FreeStanding {
  /** The originals' drawn box, in world space. */
  readonly block: Bounds;
  /** The drawn boxes of every other layer of their parent. */
  readonly neighbours: readonly Bounds[];
}

/**
 * The originals as one free-standing block, when every one is a container
 * and they share a parent that is the page or one that holds free-standing
 * children (a section); `null` otherwise.
 */
function freeStanding(
  graph: SceneGraphLike,
  sourceIds: readonly string[],
): FreeStanding | null {
  const sources = sourceIds.map((id) => graph.getNode(id));
  const parentId = sources[0]?.parentId ?? null;
  const parent = parentId === null ? null : graph.getNode(parentId);
  if (
    sources.length === 0 ||
    (parent !== null &&
      (!parent || !getParentingConfig(parent).holdsFreeStandingChildren)) ||
    sources.some(
      (node) =>
        !node ||
        node.parentId !== parentId ||
        !getParentingConfig(node).acceptsChildren,
    )
  )
    return null;
  const block = unionBounds(
    sourceIds.map((id) => getNodeRotatedVisualBounds(graph, id)),
  );
  if (!block) return null;
  const sourceSet = new Set(sourceIds);
  const siblings =
    parentId === null ? graph.getRootIds() : graph.getChildIds(parentId);
  return {
    block,
    neighbours: siblings
      .filter((id) => !sourceSet.has(id))
      .map((id) => getNodeRotatedVisualBounds(graph, id)),
  };
}

/**
 * `offset`, lengthened along its main axis until the block it moves lands on
 * no neighbour, `PLACE_RIGHT_GAP` past each one it would. Every step moves the
 * same way, so this ends after at most one step per neighbour.
 */
function clearOfNeighbours(
  { block, neighbours }: FreeStanding,
  offset: Point,
): Point {
  const horizontal = Math.abs(offset.x) >= Math.abs(offset.y);
  const forward = horizontal ? offset.x >= 0 : offset.y >= 0;
  let { x, y } = { x: block.x + offset.x, y: block.y + offset.y };
  for (;;) {
    const landing = { ...block, x, y };
    const blocker = neighbours.find(
      (other) => getIntersectionArea(landing, other) > 0,
    );
    if (!blocker) break;
    if (horizontal)
      x = forward
        ? blocker.x + blocker.width + PLACE_RIGHT_GAP
        : blocker.x - PLACE_RIGHT_GAP - block.width;
    else
      y = forward
        ? blocker.y + blocker.height + PLACE_RIGHT_GAP
        : blocker.y - PLACE_RIGHT_GAP - block.height;
  }
  return { x: x - block.x, y: y - block.y };
}
