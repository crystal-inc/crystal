import { assignNumberedNodeNames } from './assignNumberedNodeNames';
import { calculateContainerWrap } from './containerWrapPlacement';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { SceneGraph } from '../scene/SceneGraph';
import { normalizeTransformForWrite } from '../nodes/normalizeTransformForWrite';
import { getParentingConfig } from '../nodes/typeConfig/accessors';
import type { BaseNode, NodeType, TransformComponent } from '../nodes/types';
import { pruneEmptyAncestors } from './pruneEmptyAncestors';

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
      graph.addNodeWithReparentedChildren(wrapper, parentId, slot, nodeIds, {
        preserveFractionalTransform: true,
      });
    } else {
      graph.addNode(wrapper, parentId, slot, {
        preserveFractionalTransform: true,
      });
      for (const node of nodes) graph.moveNode(node!.id, wrapper.id);
    }
    for (const node of nodes) {
      const local = localPositions.get(node!.id)!;
      graph.updateComponent(
        node!.id,
        'transform',
        {
          x: local.x - localBounds.x,
          y: local.y - localBounds.y,
        },
        { preserveFractionalTransform: true },
      );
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
  const placement = calculateContainerWrap(
    graph,
    childIds,
    type,
    source.version,
  );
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
        { preserveFractionalTransform: true },
      ),
    },
  };
  const containerId = container.id;
  const containerType = container.type;
  const projected = new Map<string, BaseNode>();
  for (const node of placement.nodes) {
    const local = placement.localPositions.get(node!.id)!;
    const position = normalizeTransformForWrite(
      node!.type,
      {
        x: local.x - placement.localBounds.x,
        y: local.y - placement.localBounds.y,
      },
      { preserveFractionalTransform: true },
    );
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
            { preserveFractionalTransform: true },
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
                { preserveFractionalTransform: true },
              ),
              ...transforms.get(containerId)?.transform,
            },
          },
        };
        const preserveContainer = true;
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
                  preserveFractionalTransform: true,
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
