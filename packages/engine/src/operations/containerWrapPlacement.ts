import { withAncestorAffineReuse } from '../geometry/affine';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { SceneGraph } from '../scene/SceneGraph';
import { createNode } from '../nodes/factory';
import {
  canAcceptChildInGraph,
  getWrappingDefinitionByType,
} from '../nodes/typeConfig/accessors';
import {
  boundsFromPoints,
  computeCombinedBounds,
  getNodeBoundsRelativeToAncestor,
  localPositionUnderParent,
  getWorldBoxOrigin,
  invertAffine,
  nodeWorldAffine,
} from '../geometry';
import type { Affine2D, Bounds, Point } from '../geometry';
import { localPositionFromWorldBoxOrigin } from '../geometry/worldTransform';
import type { BaseNode, NodeType } from '../nodes/types';

/**
 * Deepest ancestor common to EVERY node in `ids`, or `null` (document root)
 * when the selection spans disjoint subtrees. Each node's root→parent ancestor
 * path is compared position-by-position; the last shared entry is the deepest
 * common ancestor. A node is never its own ancestor, so selecting a container
 * plus a node inside it resolves to that container's parent (both are then
 * pulled into the wrapper as siblings).
 */
function deepestCommonAncestorId(
  graph: SceneGraphLike,
  ids: readonly string[],
): string | null {
  // getAncestors is nearest-first ([parent, …, root]); reverse to root-first.
  const paths = ids.map((id) =>
    graph
      .getAncestors(id)
      .map((a) => a.id)
      .reverse(),
  );
  let depth = Infinity;
  for (const p of paths) depth = Math.min(depth, p.length);

  let common: string | null = null;
  for (let i = 0; i < depth; i++) {
    const candidate = paths[0]![i]!;
    if (!paths.every((p) => p[i] === candidate)) break;
    common = candidate;
  }
  return common;
}

function hasCurrentNativeWrapSource(
  graph: SceneGraphLike,
  sourceVersion: number | undefined,
): boolean {
  if (sourceVersion === undefined) return false;
  const current = SceneGraph.readNativeMutationRevision(graph);
  return current?.complete === true && current.version === sourceVersion;
}

/** Undefined declines the shortcut; null is the document-root result. */
function nativeSiblingAncestorId(
  graph: SceneGraphLike,
  nodes: readonly (BaseNode | undefined)[],
  oldParentIds: ReadonlySet<string | null>,
  sourceVersion: number | undefined,
): string | null | undefined {
  if (
    oldParentIds.size !== 1 ||
    !hasCurrentNativeWrapSource(graph, sourceVersion)
  )
    return undefined;
  const parentId = nodes[0]!.parentId;
  // An ID callback can mutate borrowed rows without publishing a revision.
  // The earlier distinct-parent set is a snapshot, not current membership.
  if (nodes.some((node) => node!.parentId !== parentId)) return undefined;
  // Native ancestor/world walkers treat the empty string as root as well.
  if (!parentId) return null;
  const parent = graph.getNode(parentId);
  if (!parent) return null;
  // Finite sizes ensure the preceding world-corner walk checked this chain's
  // cycles. Otherwise preserve the original complete ancestor traversal.
  for (const node of nodes) {
    const { width, height } = node!.components.transform;
    if (!Number.isFinite(width) || !Number.isFinite(height)) return undefined;
  }
  // Ancestor paths compare hydrated node IDs, which can differ from map keys.
  return parent.id;
}

/** One target inverse, evaluated at the first child's original read boundary. */
function nativeLocalPositionsUnderParent(
  graph: SceneGraphLike,
  nodes: readonly (BaseNode | undefined)[],
  parentId: string,
): Map<string, Point> {
  let parentInverse: Affine2D | undefined;
  return new Map<string, Point>(
    nodes.map((node) => {
      const id = node!.id;
      const current = graph.getNode(id);
      if (!current) return [id, { x: 0, y: 0 }];
      const world = getWorldBoxOrigin(graph, id);
      const { width, height } = current.components.transform;
      parentInverse ??= invertAffine(nodeWorldAffine(graph, parentId));
      return [
        id,
        localPositionFromWorldBoxOrigin(world, width, height, parentInverse),
      ];
    }),
  );
}

function calculateContainerWrapUnscoped(
  graph: SceneGraphLike,
  nodeIds: string[],
  type: Extract<NodeType, 'frame' | 'section' | 'group'>,
  nativeSourceVersion?: number,
) {
  if (nodeIds.length === 0) return null;

  const nodes = nodeIds.map((id) => graph.getNode(id));
  if (nodes.some((n) => n == null)) return null;
  const oldParentIds = new Set(nodes.map((node) => node!.parentId));

  const bounds = computeCombinedBounds(graph, new Set(nodeIds));

  const removeDefaultFills =
    getWrappingDefinitionByType(
      type,
    ).removesDefaultFillsWhenWrappingExistingNodes;
  const wrapper = createNode(type, {
    transform: {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      rotation: 0,
    },
    ...(removeDefaultFills && { fills: { fills: [] } }),
  });

  // Every selected node must be a legal child of the wrapper (e.g. a rootOnly
  // slice is rejected). Abort atomically BEFORE any mutation.
  for (const node of nodes) {
    if (!canAcceptChildInGraph(graph, wrapper, node!)) return null;
  }

  // Wrapper parent = the deepest common ancestor that accepts the wrapper type,
  // walking up when it (or an intermediate ancestor) rejects it. The root
  // always accepts a non-rootOnly wrapper, so this terminates at `null`.
  const siblingAncestor = nativeSiblingAncestorId(
    graph,
    nodes,
    oldParentIds,
    nativeSourceVersion,
  );
  let parentId: string | null =
    siblingAncestor === undefined
      ? deepestCommonAncestorId(graph, nodeIds)
      : siblingAncestor;
  while (parentId != null) {
    const parentNode = graph.getNode(parentId);
    if (parentNode == null) {
      parentId = null;
      break;
    }
    if (canAcceptChildInGraph(graph, parentNode, wrapper)) break;
    parentId = parentNode.parentId ?? null;
  }

  // Everything below is measured in the WRAPPER PARENT's local space, which is
  // the space the wrapper's own transform is stored in. The world AABB used to
  // size the wrapper above is only correct while that parent is unrotated: a
  // world-axis box is not a parent-axis box once the chain turns. So the
  // selection is re-measured against the parent's axes and the wrapper is
  // re-boxed onto it.
  // A verified snapshot uses the same union in document-root axes. Opaque
  // legacy readers retain their original second read of the placement.
  const localBounds =
    nativeSourceVersion !== undefined && parentId === null
      ? bounds
      : boundsInParentSpace(graph, nodeIds, parentId);
  wrapper.components.transform.x = localBounds.x;
  wrapper.components.transform.y = localBounds.y;
  wrapper.components.transform.width = localBounds.width;
  wrapper.components.transform.height = localBounds.height;

  // Resolve placement before rewriting any parent. The wrapper is unrotated
  // in its parent's axes, so subtracting its known local origin preserves
  // each node's world placement, including cross-parent and rotated selections.
  const localPositions =
    parentId && hasCurrentNativeWrapSource(graph, nativeSourceVersion)
      ? nativeLocalPositionsUnderParent(graph, nodes, parentId)
      : new Map(
          nodes.map((node) => [
            node!.id,
            localPositionUnderParent(graph, node!.id, parentId),
          ]),
        );

  const slot = topmostSlot(graph, nodeIds, parentId);

  return {
    nodes,
    oldParentIds,
    wrapper,
    parentId,
    localBounds,
    localPositions,
    slot,
  };
}

/**
 * Where the wrapper goes among `parentId`'s children: the slot of the topmost
 * wrapped branch, so wrapping never reorders a flow or lifts the stacking.
 * `undefined` (append) when no wrapped node sits under `parentId`.
 */
function topmostSlot(
  graph: SceneGraphLike,
  ids: readonly string[],
  parentId: string | null,
): number | undefined {
  const siblings = graph.getChildIds(parentId);
  const branches = new Set<string>();
  for (const id of ids) {
    let branch = graph.getNode(id);
    while (branch && branch.parentId !== parentId) {
      branch = branch.parentId ? graph.getNode(branch.parentId) : undefined;
    }
    if (branch) branches.add(branch.id);
  }
  if (branches.size === 1) {
    const slot = siblings.indexOf(branches.values().next().value!);
    return slot < 0 ? undefined : slot;
  }
  for (let slot = siblings.length - 1; slot >= 0; slot -= 1) {
    if (branches.has(siblings[slot]!)) return slot;
  }
  return undefined;
}

/**
 * AABB enclosing `ids`, measured along `parentId`'s axes (world axes when it is
 * `null`). Mirrors `computeCombinedBounds`' union rule — two opposite corners
 * per node — so a root-level wrap produces byte-identical numbers to it.
 */
function boundsInParentSpace(
  graph: SceneGraphLike,
  ids: readonly string[],
  parentId: string | null,
): Bounds {
  if (parentId === null) return computeCombinedBounds(graph, new Set(ids));

  const points: Point[] = [];
  for (const id of ids) {
    const b = getNodeBoundsRelativeToAncestor(graph, id, parentId);
    points.push({ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y + b.height });
  }
  return boundsFromPoints(points);
}

/**
 * Wraps the given nodes in a new container node (frame, section, or group).
 *
 * The wrapper is placed at the selection's DEEPEST COMMON ANCESTOR (the
 * document root when the selection spans disjoint subtrees), and every node —
 * regardless of its original parent — is reparented into it keeping its
 * on-screen (world) position. A same-parent selection resolves its common
 * ancestor to that shared parent, so it behaves exactly as before.
 *
 * If the common ancestor cannot legally hold the wrapper type (e.g. a
 * `section` wrapper whose common ancestor is a plain frame — a section may only
 * live under a section or the root), the placement walks UP to the nearest
 * accepting ancestor; the root always accepts a non-`rootOnly` wrapper.
 *
 * Returns the raw container placement, or `null` when `nodeIds` is empty, a node is
 * missing, or any node cannot be a legal child of the wrapper (e.g. a
 * `rootOnly` slice).
 */
export function calculateContainerWrap(
  graph: SceneGraphLike,
  nodeIds: string[],
  type: Extract<NodeType, 'frame' | 'section' | 'group'>,
  nativeSourceVersion?: number,
) {
  return withAncestorAffineReuse(() =>
    calculateContainerWrapUnscoped(graph, nodeIds, type, nativeSourceVersion),
  );
}
