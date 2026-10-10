import { assignNumberedNodeNames } from './assignNumberedNodeNames';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { SceneGraph } from '../scene/SceneGraph';
import { createNode } from '../nodes/factory';
import { normalizeTransformForWrite } from '../nodes/normalizeTransformForWrite';
import {
  canAcceptChildInGraph,
  getWrappingDefinitionByType,
  getParentingConfig,
} from '../nodes/typeConfig/accessors';
import {
  boundsFromPoints,
  computeCombinedBounds,
  getNodeBoundsRelativeToAncestor,
  localPositionUnderParent,
} from '../geometry';
import type { Bounds, Point } from '../geometry';
import type { BaseNode, NodeType, TransformComponent } from '../nodes/types';
import { pruneEmptyAncestors } from './pruneEmptyAncestors';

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
function calculateContainerWrap(
  graph: SceneGraphLike,
  nodeIds: string[],
  type: Extract<NodeType, 'frame' | 'section' | 'group'>,
  reuseWorldBounds = false,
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
  let parentId: string | null = deepestCommonAncestorId(graph, nodeIds);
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
    reuseWorldBounds && parentId === null
      ? bounds
      : boundsInParentSpace(graph, nodeIds, parentId);
  wrapper.components.transform.x = localBounds.x;
  wrapper.components.transform.y = localBounds.y;
  wrapper.components.transform.width = localBounds.width;
  wrapper.components.transform.height = localBounds.height;

  // Resolve placement before rewriting any parent. The wrapper is unrotated
  // in its parent's axes, so subtracting its known local origin preserves
  // each node's world placement, including cross-parent and rotated selections.
  const localPositions = new Map(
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

/** Apply the shared raw placement through the caller's existing write policy. */
export function wrapInContainer(
  graph: SceneGraphLike,
  nodeIds: string[],
  type: Extract<NodeType, 'frame' | 'section' | 'group'>,
  nameBase?: string,
): string | null {
  const placement = calculateContainerWrap(graph, nodeIds, type);
  if (!placement) return null;
  const {
    nodes,
    oldParentIds,
    wrapper,
    parentId,
    localBounds,
    localPositions,
    slot,
  } = placement;

  graph.batchUpdate(() => {
    assignNumberedNodeNames(graph, [wrapper], nameBase);
    if (graph.addNodeWithReparentedChildren) {
      graph.addNodeWithReparentedChildren(wrapper, parentId, slot, nodeIds);
    } else {
      graph.addNode(wrapper, parentId, slot);
      for (const node of nodes) graph.moveNode(node!.id, wrapper.id);
    }
    for (const node of nodes) {
      const local = localPositions.get(node!.id)!;
      graph.updateComponent(node!.id, 'transform', {
        x: local.x - localBounds.x,
        y: local.y - localBounds.y,
      });
    }
    for (const oldParentId of oldParentIds) {
      pruneEmptyAncestors(graph, oldParentId);
    }
  });

  return wrapper.id;
}

export interface PreparedWrapTransform {
  readonly transform: Partial<TransformComponent>;
  readonly preserveFractionalTransform: boolean;
}

export interface PreparedContainerWrapRead {
  getNode(id: string): BaseNode | undefined;
  getParentId(id: string): string | null | undefined;
  getChildIds(parentId: string): readonly string[];
  getRootIds(): readonly string[];
  getRevision(): number | string;
}

export interface PreparedContainerWrap {
  readonly container: BaseNode;
  project(container?: BaseNode): PreparedContainerWrapRead;
  materialize(
    container: BaseNode,
    transforms: ReadonlyMap<string, PreparedWrapTransform>,
  ): void;
}

/** Native, single-use wrapping preparation; unsafe readers decline with undefined. */
export function prepareWrapInContainer(
  graph: SceneGraphLike,
  nodeIds: string[],
  type: Extract<NodeType, 'frame' | 'section' | 'group'>,
  nameBase?: string,
): PreparedContainerWrap | null | undefined {
  const source = SceneGraph.readNativeMutationRevision(graph);
  if (!source?.complete) return undefined;
  const childIds = [...nodeIds];
  const selected = new Set(childIds);
  if (selected.size !== childIds.length) return undefined;
  const placement = calculateContainerWrap(graph, childIds, type, true);
  if (!placement) return null;
  const { wrapper, parentId, slot } = placement;
  assignNumberedNodeNames(graph, [wrapper], nameBase);
  const container: BaseNode = {
    ...wrapper,
    parentId,
    components: {
      ...wrapper.components,
      transform: normalizeTransformForWrite(
        wrapper.type,
        wrapper.components.transform,
      ),
    },
  };
  const containerId = container.id;
  const containerType = container.type;
  const projected = new Map<string, BaseNode>();
  for (const node of placement.nodes) {
    const local = placement.localPositions.get(node!.id)!;
    const position = normalizeTransformForWrite(node!.type, {
      x: local.x - placement.localBounds.x,
      y: local.y - placement.localBounds.y,
    });
    projected.set(node!.id, {
      ...node!,
      parentId: containerId,
      components: {
        ...node!.components,
        transform: { ...node!.components.transform, ...position },
      },
    });
  }

  // Each original parent list is read once. Insert at the OLD stacking slot
  // before removing selected children; filtering first would shift that slot.
  const originalLists = new Map<string | null, readonly string[]>();
  const originalList = (id: string | null): readonly string[] => {
    let list = originalLists.get(id);
    if (list === undefined) {
      list = graph.getChildIds(id);
      originalLists.set(id, list);
    }
    return list;
  };
  const destination = [...originalList(parentId)];
  destination.splice(slot ?? destination.length, 0, containerId);
  originalLists.set(parentId, destination);
  originalLists.set(containerId, childIds);
  const remaining = new Map<string | null, Set<string>>();
  const remainingChildren = (id: string | null): Set<string> => {
    let children = remaining.get(id);
    if (children === undefined) {
      children = new Set(
        id === containerId
          ? childIds
          : originalList(id).filter((child) => !selected.has(child)),
      );
      remaining.set(id, children);
    }
    return children;
  };
  remainingChildren(parentId);
  const removed = new Set<string>();
  for (const oldParentId of placement.oldParentIds) {
    let id = oldParentId;
    while (id !== null && !removed.has(id)) {
      const node = graph.getNode(id);
      if (
        !node ||
        !getParentingConfig(node).removeWhenEmpty ||
        remainingChildren(id).size > 0
      )
        break;
      // Legacy permits selected ancestors as well as descendants. Its live
      // pruning remains the fallback when that could remove a selected group.
      if (selected.has(id)) return undefined;
      removed.add(id);
      remainingChildren(node.parentId).delete(id);
      id = node.parentId;
    }
    // Non-group old parents still lose all moved children in the prepared read.
    remainingChildren(oldParentId);
  }
  const lists = new Map<string | null, readonly string[]>();
  for (const [id, original] of originalLists) {
    const children = remaining.get(id);
    lists.set(
      id,
      children === undefined
        ? original
        : original.filter((child) => children.has(child)),
    );
  }
  let consumed = false;
  const assertActive = (): void => {
    if (consumed)
      throw new Error('Prepared container wrap is already consumed');
  };
  const assertSource = (): void => {
    const current = SceneGraph.readNativeMutationRevision(graph);
    if (!current?.complete || current.version !== source.version)
      throw new Error('Prepared container wrap source is stale');
  };
  const checkContainer = (value: BaseNode): void => {
    if (
      value.id !== containerId ||
      value.type !== containerType ||
      value.parentId !== parentId
    )
      throw new Error(
        'Prepared container identity, type and parent must stay fixed',
      );
  };
  assertSource();

  return {
    container,
    project(value = container) {
      assertActive();
      checkContainer(value);
      assertSource();
      const projectedContainer: BaseNode = {
        ...value,
        components: {
          ...value.components,
          transform: normalizeTransformForWrite(
            value.type,
            value.components.transform,
          ),
        },
      };
      return {
        getNode(id) {
          assertActive();
          if (removed.has(id)) return undefined;
          return id === containerId
            ? projectedContainer
            : (projected.get(id) ?? graph.getNode(id));
        },
        getParentId(id) {
          assertActive();
          if (removed.has(id)) return undefined;
          return id === containerId
            ? parentId
            : projected.has(id)
              ? projected.get(id)!.parentId
              : graph.getNode(id)?.parentId;
        },
        getChildIds(id) {
          assertActive();
          return removed.has(id)
            ? []
            : (lists.get(id) ?? graph.getChildIds(id));
        },
        getRootIds() {
          assertActive();
          return lists.get(null) ?? graph.getRootIds();
        },
        getRevision() {
          assertActive();
          const current = SceneGraph.readNativeMutationRevision(graph);
          return current?.complete
            ? current.version
            : 'unavailable-native-wrap';
        },
      };
    },
    materialize(value, transforms) {
      assertActive();
      consumed = true;
      try {
        checkContainer(value);
        const finalContainer = {
          ...value,
          components: {
            ...value.components,
            transform: {
              ...normalizeTransformForWrite(
                value.type,
                value.components.transform,
              ),
              ...transforms.get(containerId)?.transform,
            },
          },
        };
        const preserveContainer =
          transforms.get(containerId)?.preserveFractionalTransform ?? false;
        assertSource();
        graph.batchUpdate(
          () => {
            // Existing identities are preflighted before parent/top-level writes.
            // Each mandatory author XY and derived remainder share one writer call.
            for (const id of childIds) {
              if (!graph.getNode(id)) continue;
              const authored = projected.get(id)!.components.transform;
              const derived = transforms.get(id);
              graph.updateComponent(
                id,
                'transform',
                {
                  ...derived?.transform,
                  x: derived?.transform.x ?? authored.x,
                  y: derived?.transform.y ?? authored.y,
                },
                {
                  authoredPosition: true,
                  reconcileTransform: true,
                  preserveFractionalTransform:
                    derived?.preserveFractionalTransform ?? false,
                },
              );
            }
            for (const [id, row] of transforms) {
              if (id === containerId || selected.has(id) || removed.has(id))
                continue;
              if (!graph.getNode(id)) continue;
              graph.updateComponent(id, 'transform', row.transform, {
                reconcileTransform: true,
                preserveFractionalTransform: row.preserveFractionalTransform,
              });
            }
            graph.addNodeWithReparentedChildren!(
              finalContainer,
              parentId,
              slot,
              childIds,
              {
                preserveFractionalTransform: preserveContainer,
              },
            );
            for (const id of removed) graph.removeNodeOnly(id);
          },
          { expectedVersion: source.version },
        );
      } finally {
        projected.clear();
        lists.clear();
        originalLists.clear();
        for (const children of remaining.values()) children.clear();
        remaining.clear();
        selected.clear();
        removed.clear();
        childIds.length = 0;
        placement.nodes.length = 0;
        placement.localPositions.clear();
        placement.oldParentIds.clear();
      }
    },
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
