import {
  concatAffine,
  getEffectPadding,
  getIntersectionArea,
  getNodeRotatedVisualBounds,
  getNodeStrokeOutset,
  IDENTITY_AFFINE,
  mapAffineBoxBounds,
  nodeLocalAffine,
  PLACE_RIGHT_GAP,
  transformAffine,
  unionBounds,
  wrapSignedDegrees,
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
 *
 * `turns` turns the copy of each original (keyed by the original) that many
 * degrees about its centre, as a repeat does after the last copy was turned.
 * A turned copy is cleared of its neighbours by the box it is drawn in once
 * turned, exactly as an unturned copy is by its own.
 */
export function planDuplicatePlacement(
  graph: SceneGraphLike,
  forest: PreparedDuplicateForest,
  placement: DuplicatePlacement,
  turns: ReadonlyMap<string, number> = NO_TURNS,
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
    turns,
  );
  const placed = new Map<string, DuplicateRootPlacement>();
  roots.forEach((root, i) => {
    const point = points[i];
    if (!point) return;
    const source = graph.getNode(root.sourceId);
    // A variant's copy stands beside its Component Set, as an instance: its
    // place is the set's to decide, not an offset from the variant.
    if (!source || root.anchorId !== root.sourceId) {
      placed.set(root.resultId, point);
      return;
    }
    const moved = offset !== null && !isPlacedByFlow(graph, source);
    // A repeat also turns the copy as much as the last copy was turned.
    const turn = turns.get(source.id) ?? 0;
    if (!moved && turn === 0) {
      placed.set(root.resultId, point);
      return;
    }
    const { x, y, rotation } = source.components.transform;
    placed.set(root.resultId, {
      ...point,
      transform: {
        x: moved ? x + offset.x : x,
        y: moved ? y + offset.y : y,
        ...(turn === 0 ? {} : { rotation: wrapSignedDegrees(rotation + turn) }),
      },
    });
  });
  return placed;
}

const NO_TURNS: ReadonlyMap<string, number> = new Map();

function resolveOffset(
  graph: SceneGraphLike,
  sourceIds: readonly string[],
  placement: DuplicatePlacement,
  turns: ReadonlyMap<string, number>,
): Point | null {
  if (placement === 'auto') {
    const free = freeStanding(graph, sourceIds, turns);
    // The copies' left edge a gap past the originals' right edge.
    return free
      ? clearOfNeighbours(free, {
          x: free.block.x + free.block.width + PLACE_RIGHT_GAP - free.copies.x,
          y: 0,
        })
      : null;
  }
  if ('repeat' in placement) {
    const free = freeStanding(graph, sourceIds, turns);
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
  /** The copies' drawn box where the originals stand: `block`, turned. */
  readonly copies: Bounds;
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
  turns: ReadonlyMap<string, number>,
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
  const copies = unionBounds(
    sourceIds.map((id) => turnedVisualBounds(graph, id, turns.get(id) ?? 0)),
  );
  if (!block || !copies) return null;
  const sourceSet = new Set(sourceIds);
  const siblings =
    parentId === null ? graph.getRootIds() : graph.getChildIds(parentId);
  return {
    block,
    copies,
    neighbours: siblings
      .filter((id) => !sourceSet.has(id))
      .map((id) => getNodeRotatedVisualBounds(graph, id)),
  };
}

/**
 * The box a node is drawn in once turned by `turn` degrees about its centre,
 * where it stands: `getNodeRotatedVisualBounds` of the turned node.
 */
function turnedVisualBounds(
  graph: SceneGraphLike,
  id: string,
  turn: number,
): Bounds {
  const node = graph.getNode(id);
  if (!node || turn === 0) return getNodeRotatedVisualBounds(graph, id);
  const { transform } = node.components;
  let world = concatAffine(
    transformAffine({ ...transform, rotation: transform.rotation + turn }),
    IDENTITY_AFFINE,
  );
  for (
    let parent = node.parentId ? graph.getNode(node.parentId) : undefined;
    parent;
    parent = parent.parentId ? graph.getNode(parent.parentId) : undefined
  )
    world = concatAffine(nodeLocalAffine(parent), world);
  const box = mapAffineBoxBounds(world, transform.width, transform.height);
  if (!box) return getNodeRotatedVisualBounds(graph, id);
  const pad = getNodeStrokeOutset(node) + getEffectPadding(node);
  return {
    x: box.x - pad,
    y: box.y - pad,
    width: box.width + pad * 2,
    height: box.height + pad * 2,
  };
}

/**
 * `offset`, lengthened along its main axis until the copies it moves land on
 * no neighbour, `PLACE_RIGHT_GAP` past each one they would. Every step moves
 * the same way, so this ends after at most one step per neighbour.
 */
function clearOfNeighbours(
  { copies: block, neighbours }: FreeStanding,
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
